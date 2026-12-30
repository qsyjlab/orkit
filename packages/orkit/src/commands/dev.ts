import { toLocalDateTimeString } from '../time.ts'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { expandWithEntryProjects, loadWorkspace, selectProjects } from '../config.ts'
import { ConfigError, ExecutionError, UsageError } from '../errors.ts'
import { ensureDir } from '../fs-utils.ts'
import { dependencyClosure, runtimeLayers } from '../graph.ts'
import { formatTable } from '../table.ts'
import { acquireLock } from '../lock.ts'
import { waitForProjectHealth } from '../health.ts'
import { sampleProcess } from '../process-info.ts'
import {
  DEFAULT_PORT_RETRIES,
  allocatePorts,
  buildDevServices,
  buildEntryAddress,
  detectPortConflict,
  findListenerPid,
  processGroupOf,
  type PortAssignment,
} from '../dev-runtime.ts'
import type { DevService } from '../dev-helper.ts'
import {
  ensureStateLayout,
  readInstances,
  readPorts,
  statePath,
  writeInstances,
  writePorts,
} from '../state.ts'
import { buildTaskEnv, resolveCommand } from '../tasks.ts'
import type { CommandContext, CommandResult } from '../context.ts'
import type { Project, Workspace } from '../types.ts'

/** 子进程最近输出保留长度（端口冲突判定用） */
const OUTPUT_TAIL_LIMIT = 4096

export interface DevOptions {
  /** 选择工程；默认空数组（全部声明 runtime 的工程）。 */
  projects: string[]
  /** 就绪后打开首个地址；默认 false。 */
  open: boolean
  /** 只等待端口监听，不做健康检查；默认 false。 */
  noHealth: boolean
  /** 单个服务失败时保留其余服务；默认 false（整组停止）。 */
  keepGoing: boolean
  /** 启动期端口冲突的最大重试次数；默认 3（0 关闭）。 */
  portRetries?: number
}

interface DevProcess {
  project: Project
  child: ChildProcess
  logStream: fs.WriteStream
  logFile: string
  port: number | null
  startedAt: string
  /** 最近输出（stdout+stderr 尾部），用于端口冲突判定 */
  recentOutput: string
}

interface StartupError extends Error {
  code?: string
  projectId?: string
}

interface DevSession {
  assignments: Map<string, PortAssignment>
  services: DevService[]
  /** 注入子进程的 ORKIT_SERVICES 字符串 */
  env: string
}

export async function devCommand(context: CommandContext, options: DevOptions): Promise<CommandResult> {
  const workspace = await loadWorkspace(context.cwd)
  for (const warning of workspace.warnings) {
    context.logger.warn(warning)
  }
  ensureStateLayout(workspace)

  const requested = options.projects.length > 0
    ? selectProjects(workspace, options.projects)
    : workspace.projects.filter(project => project.runtime)

  const withoutRuntime = requested.filter(project => !project.runtime)
  if (withoutRuntime.length > 0) {
    throw new ConfigError('所选工程未声明 runtime，不能参与 dev', withoutRuntime.map(project => ({
      path: `projects.${project.qualifiedId}.runtime`,
      code: 'RUNTIME_MISSING',
      message: '未声明 runtime',
    })))
  }
  if (requested.length === 0) {
    throw new UsageError('没有声明 runtime 的工程；dev 只启动带 runtime 配置的工程')
  }

  // 选中微应用时自动带上其入口工程（role=master），保证地址表 ENTRY 可计算
  const selected = dependencyClosure(workspace, expandWithEntryProjects(workspace, requested), 'runtimeDependsOn')
  const missingRuntimeDependency = selected.filter(project => !project.runtime)
  if (missingRuntimeDependency.length > 0) {
    throw new ConfigError('运行依赖未声明 runtime', missingRuntimeDependency.map(project => ({
      path: `projects.${project.qualifiedId}.runtime`,
      code: 'RUNTIME_MISSING',
      message: '被 runtimeDependsOn 引用，但未声明 runtime',
    })))
  }

  const { layers } = runtimeLayers(workspace, selected)
  const order = layers.flat()
  const maxRetries = options.portRetries ?? DEFAULT_PORT_RETRIES

  const ports = readPorts(workspace)
  const instances = readInstances(workspace)

  // 同一工作区同一时刻只允许一个 dev 会话
  const releaseDevLock = acquireLock(statePath(workspace, 'locks', 'dev.lock'))

  const handles = new Map<string, DevProcess>()
  let shuttingDown = false
  /** 启动/重试阶段：此期间子进程退出由 bootstrap 统一处理，不触发整组 shutdown */
  let starting = true
  let attempt = 0
  let resolveDone: (code: number) => void = () => undefined
  const done = new Promise<number>(resolve => {
    resolveDone = resolve
  })

  const persist = (): void => {
    writePorts(workspace, ports)
    writeInstances(workspace, instances)
  }

  /** 停止一组句柄（发 SIGINT → 6s → SIGKILL），按需清理状态记录。 */
  const stopHandles = async (list: DevProcess[], removeRecords: boolean): Promise<void> => {
    for (const handle of list) {
      signalGroup(handle.child, 'SIGINT')
    }
    await Promise.all(list.map(handle => waitExit(handle.child, 6000)))
    for (const handle of list) {
      if (!hasExited(handle.child)) {
        signalGroup(handle.child, 'SIGKILL')
      }
      handle.logStream.end()
      if (removeRecords) {
        delete instances.instances[handle.project.qualifiedId]
        delete ports.ports[handle.project.qualifiedId]
      }
      handles.delete(handle.project.qualifiedId)
    }
  }

  const shutdown = async (code: number): Promise<void> => {
    if (shuttingDown) {
      return
    }
    shuttingDown = true
    context.logger.info('正在停止 dev 实例…')
    await stopHandles([...handles.values()], true)
    persist()
    context.logger.info('dev 已停止，端口租约已释放')
    resolveDone(code)
  }

  const onSignal = (): void => {
    void shutdown(130)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  try {
    const buildSession = async (reserved?: Map<string, number>): Promise<DevSession> => {
      const assignments = await allocatePorts(order, reserved ? { reserved } : {})
      const built = buildDevServices(workspace, assignments, order)
      return { assignments, services: built.services, env: built.envJson }
    }

    let session: DevSession = await buildSession()

    const startOne = async (project: Project): Promise<void> => {
      const command = resolveCommand(project, 'dev', 'dev') ?? resolveCommand(project, 'start', 'dev')
      if (!command) {
        throw new ExecutionError(
          'TASK_MISSING',
          `工程 ${project.qualifiedId} 没有 dev/start 命令，无法启动`,
        )
      }

      const assignment = session.assignments.get(project.qualifiedId)
      const port = assignment?.port ?? null
      const logFile = statePath(workspace, 'logs', 'dev', `${project.repoId}__${project.id}.log`)
      ensureDir(path.dirname(logFile))
      const logStream = fs.createWriteStream(logFile, { flags: 'w' })

      // PORT + ORKIT_SERVICES 注入所有 runtime 工程；未声明端口的工程不注入 PORT
      const env = buildTaskEnv(project, 'dev', context.profile, {
        ...(port !== null ? { PORT: String(port), ORKIT_PORT: String(port) } : {}),
        ORKIT_SERVICES: session.env,
        ...(project.runtime?.basePath ? { ORKIT_BASE_PATH: project.runtime.basePath } : {}),
      })

      const startedAt = toLocalDateTimeString()
      const child = spawn(command, {
        cwd: project.absRoot,
        shell: true,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
      })

      const handle: DevProcess = {
        project,
        child,
        logStream,
        logFile,
        port,
        startedAt,
        recentOutput: '',
      }
      handles.set(project.qualifiedId, handle)

      const prefix = `[${project.qualifiedId}] `
      const write = (chunk: Buffer): void => {
        logStream.write(chunk)
        handle.recentOutput = (handle.recentOutput + chunk.toString()).slice(-OUTPUT_TAIL_LIMIT)
        for (const line of chunk.toString().split('\n')) {
          if (line.length > 0) {
            context.logger.child(`${prefix}${line}`)
          }
        }
      }
      child.stdout?.on('data', write)
      child.stderr?.on('data', write)

      child.on('exit', (code, signal) => {
        // 启动/重试阶段的退出由 bootstrap 的失败处理统一接管
        if (shuttingDown || starting) {
          return
        }
        context.logger.warn(`${project.qualifiedId} 进程退出（code=${code ?? '-'} signal=${signal ?? '-'}）`)
        delete instances.instances[project.qualifiedId]
        delete ports.ports[project.qualifiedId]
        persist()
        handles.delete(project.qualifiedId)

        if (!options.keepGoing || handles.size === 0) {
          void shutdown(1)
        }
      })

      const sampledStart = sampleProcess(child.pid ?? null)
      if (port !== null) {
        ports.ports[project.qualifiedId] = {
          port,
          pid: child.pid ?? null,
          health: 'starting',
          updatedAt: toLocalDateTimeString(),
        }
      }
      instances.instances[project.qualifiedId] = {
        projectId: project.qualifiedId,
        pid: child.pid ?? null,
        port,
        command,
        startedAt,
        health: 'starting',
        source: 'dev',
        mode: 'dev',
        logFile: path.relative(workspace.root, logFile),
        pgid: child.pid ?? null,
        psLstart: sampledStart.lstart ?? undefined,
        psCommand: sampledStart.command ?? undefined,
      }
      persist()

      context.logger.info(
        `${project.qualifiedId} 启动: ${command}${port !== null ? ` (port ${port}${assignment?.source === 'preferred' ? '，preferred 分配' : ''})` : ''}`,
      )

      try {
        await waitForProjectHealth(project, port, {
          isAlive: () => !hasExited(child),
          noHealth: options.noHealth,
          logger: context.logger,
        })
      } catch (error) {
        const failure = new Error((error as Error).message) as StartupError
        failure.code = (error as { code?: string }).code ?? 'START_FAILED'
        failure.projectId = project.qualifiedId
        throw failure
      }

      const sampledRunning = sampleProcess(child.pid ?? null)
      if (port !== null) {
        ports.ports[project.qualifiedId] = {
          port,
          pid: child.pid ?? null,
          health: 'running',
          updatedAt: toLocalDateTimeString(),
        }
      }
      instances.instances[project.qualifiedId] = {
        projectId: project.qualifiedId,
        pid: child.pid ?? null,
        port,
        command,
        startedAt,
        health: 'running',
        source: 'dev',
        mode: 'dev',
        logFile: path.relative(workspace.root, logFile),
        pgid: sampledRunning.pgid ?? child.pid ?? null,
        psLstart: sampledRunning.lstart ?? sampledStart.lstart ?? undefined,
        psCommand: sampledRunning.command ?? sampledStart.command ?? undefined,
      }
      persist()
      context.logger.success(`${project.qualifiedId} 健康检查通过`)
    }

    // ---------------- 启动（含端口冲突重试） ----------------
    for (;;) {
      try {
        starting = true
        for (const layer of layers) {
          const pending = layer.filter(project => !handles.has(project.qualifiedId))
          if (pending.length > 0) {
            await Promise.all(pending.map(project => startOne(project)))
          }
        }
        starting = false
        break
      } catch (error) {
        const failure = error as StartupError
        const failedId = failure.projectId
        const failedProject = failedId ? workspace.byId.get(failedId) : undefined
        const assignment = failedId ? session.assignments.get(failedId) : undefined

        if (failedProject && assignment && assignment.source !== 'fixed') {
          const handle = handles.get(failedProject.qualifiedId)
          const listenerPid = findListenerPid(assignment.port)
          const listenerPgid = listenerPid !== null ? processGroupOf(listenerPid) : null
          const conflict = detectPortConflict({
            allocatedPort: assignment.port,
            childPgid: handle?.child.pid ?? null,
            listenerPid,
            listenerPgid,
            stderrTail: handle?.recentOutput ?? '',
          })

          if (conflict && attempt < maxRetries) {
            attempt += 1
            context.logger.warn(
              `${failedProject.qualifiedId} 的端口 ${assignment.port} 被占用，重新分配并重启非 fixed 工程（第 ${attempt}/${maxRetries} 次重试）`,
            )
            starting = true
            // 保留健康的 fixed 工程（如后端），只重启非 fixed 工程
            const keep = [...handles.values()].filter(
              current => session.assignments.get(current.project.qualifiedId)?.source === 'fixed',
            )
            const drop = [...handles.values()].filter(
              current => session.assignments.get(current.project.qualifiedId)?.source !== 'fixed',
            )
            await stopHandles(drop, true)
            persist()
            const reserved = new Map<string, number>()
            for (const kept of keep) {
              const keptAssignment = session.assignments.get(kept.project.qualifiedId)
              if (keptAssignment) {
                reserved.set(kept.project.qualifiedId, keptAssignment.port)
              }
            }
            session = await buildSession(reserved)
            continue
          }
        }

        await shutdown(1)
        return {
          ok: false,
          exitCode: 1,
          error: {
            code: failure.code ?? 'DEV_FAILED',
            message: failure.message,
          },
        }
      }
    }

    // ---------------- 地址表 ----------------
    const portOf = (target: Project): number | null => {
      const running = handles.get(target.qualifiedId)
      if (running && running.port !== null) {
        return running.port
      }
      return session.assignments.get(target.qualifiedId)?.port ?? null
    }

    const addresses = [...handles.values()].map(handle => {
      const project = handle.project
      const entry = buildEntryAddress(workspace, project, portOf)
      if (entry.reason === 'ENTRY_PROJECT_MISSING') {
        context.logger.warn(`${project.qualifiedId} 找不到入口工程（role=master），ENTRY 置空`)
      } else if (entry.reason === 'ENTRY_PORT_UNAVAILABLE') {
        context.logger.warn(
          `${project.qualifiedId} 的入口工程 ${entry.entryProject?.qualifiedId ?? '?'} 未运行或未分配端口，ENTRY 置空`,
        )
      }
      return {
        projectId: project.qualifiedId,
        role: project.runtime?.role ?? 'service',
        port: handle.port,
        health: 'running' as const,
        basePath: project.runtime?.basePath ?? '',
        /** 浏览器入口（微应用 = 入口工程端口 + entryPath） */
        entryUrl: entry.url,
        entryProject: entry.entryProject?.qualifiedId ?? null,
        /** 兼容字段：等同 entryUrl 或 '-'（直连端口仅供调试） */
        url: entry.url ?? '-',
        pid: handle.child.pid ?? null,
        logFile: path.relative(workspace.root, handle.logFile),
      }
    })

    if (context.json) {
      process.stdout.write(
        `${JSON.stringify({ ok: true, command: 'dev', data: { workspace: workspace.root, addresses } }, null, 2)}\n`,
      )
    } else {
      context.logger.info('地址表:')
      context.logger.info(
        formatTable(
          ['PROJECT', 'ROLE', 'PORT', 'HEALTH', 'ENTRY', 'PID', 'LOG'],
          addresses.map(address => [
            address.projectId,
            address.role,
            String(address.port ?? '-'),
            address.health,
            address.entryUrl ?? '-',
            String(address.pid ?? '-'),
            address.logFile,
          ]),
        ),
      )
      context.logger.info('微应用直连端口仅供调试；浏览器入口见 ENTRY 列')
      context.logger.info('按 Ctrl+C 停止全部实例')
    }

    if (options.open) {
      const target =
        addresses.find(address => address.role === 'master' && address.entryUrl) ??
        addresses.find(address => address.entryUrl)
      if (target?.entryUrl) {
        const opener = process.platform === 'darwin' ? 'open' : 'xdg-open'
        spawn(opener, [target.entryUrl], { detached: true, stdio: 'ignore' }).unref()
      }
    }

    const exitCode = await done
    return {
      ok: exitCode === 0,
      exitCode,
      streamed: true,
      data: { addresses },
    }
  } finally {
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
    releaseDevLock()
  }
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

function waitExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  return new Promise(resolve => {
    if (hasExited(child)) {
      resolve()
      return
    }
    const timer = setTimeout(() => resolve(), timeoutMs)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid && !hasExited(child)) {
    try {
      process.kill(-child.pid, signal)
      return
    } catch {
      // fall through
    }
  }
  try {
    child.kill(signal)
  } catch {
    // 已退出
  }
}
