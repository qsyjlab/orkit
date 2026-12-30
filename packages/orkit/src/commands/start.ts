/**
 * `orkit start`：后台常驻启动 runtime 工程（P0-3）。
 *
 * 与 `dev` 的区别：
 * - `dev` 是前台调试会话：聚合日志到终端、Ctrl+C 整组停止；
 * - `start` 是后台常驻：detached 启动、日志写 `.orkit/logs/start/`、等待健康后立即返回；
 *   实例记录写入 `.orkit/state/instances.json`（source=start，含 pid/端口/命令行/进程启动时间），
 *   之后用 `orkit stop` / `orkit restart` 管理，`orkit status` 查看。
 *
 * 行为：
 * - 只接受声明 `runtime` 的工程；未指定 `--project` 时为全部 runtime 工程；选中微应用自动带上入口工程；
 * - 端口与 `dev` 相同：启动前统一分配（fixed / preferred 两阶段 / range），注入 `PORT`、`ORKIT_PORT`、
 *   `ORKIT_SERVICES`；`fixed` 被占直接失败（不自动顺延）；
 * - 命令解析：`tasks.start` ?? `tasks.dev`；当显式声明了 `tasks.start` 且存在 build 命令时，
 *   默认先执行一次 build（mode=dev），`--skip-build` 可跳过；
 * - 已由 orkit 启动且仍存活的工程：幂等提示 already-running（`--force` 先停再起）；
 *   前台 `dev` 会话中的工程不会被 start 抢占；
 * - 健康检查超时或进程提前退出：终止该进程组、清理记录，记为失败（退出码 1）。
 */
import { toLocalDateTimeString } from '../time.ts'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { expandWithEntryProjects, loadWorkspace, selectProjects } from '../config.ts'
import { ConfigError, UsageError } from '../errors.ts'
import { ensureDir } from '../fs-utils.ts'
import { dependencyClosure } from '../graph.ts'
import { acquireLock, isProcessAlive } from '../lock.ts'
import { allocatePorts, buildDevServices, type PortAssignment } from '../dev-runtime.ts'
import { waitForProjectHealth } from '../health.ts'
import { sampleProcess, signalGroupOrPid, waitForProcessExit } from '../process-info.ts'
import { stopInstance } from '../instance-ops.ts'
import {
  ensureStateLayout,
  readInstances,
  readPorts,
  statePath,
  writeInstances,
  writePorts,
} from '../state.ts'
import { buildTaskEnv, resolveCommand, runTask } from '../tasks.ts'
import { formatTable } from '../table.ts'
import type { CommandContext, CommandResult } from '../context.ts'
import type { InstanceRecord, Project } from '../types.ts'

export interface StartOptions {
  /** 选择工程；默认空数组（全部声明 runtime 的工程）。 */
  projects: string[]
  /** 跳过启动前的构建（仅对显式声明 tasks.start 且有 build 命令的工程生效）。 */
  skipBuild: boolean
  /** 已运行时先停止再启动。 */
  force: boolean
}

type StartStatus = 'started' | 'already-running' | 'failed'

interface StartEntry {
  projectId: string
  status: StartStatus
  pid?: number | null
  port?: number | null
  log?: string
  reason?: string
}

export async function startCommand(context: CommandContext, options: StartOptions): Promise<CommandResult> {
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
    throw new ConfigError('所选工程未声明 runtime，不能 start', withoutRuntime.map(project => ({
      path: `projects.${project.qualifiedId}.runtime`,
      code: 'RUNTIME_MISSING',
      message: '未声明 runtime',
    })))
  }
  if (requested.length === 0) {
    throw new UsageError('没有声明 runtime 的工程；start 只启动带 runtime 配置的工程')
  }

  const selected = dependencyClosure(workspace, expandWithEntryProjects(workspace, requested), 'runtimeDependsOn')
  const missingRuntimeDependency = selected.filter(project => !project.runtime)
  if (missingRuntimeDependency.length > 0) {
    throw new ConfigError('运行依赖未声明 runtime', missingRuntimeDependency.map(project => ({
      path: `projects.${project.qualifiedId}.runtime`,
      code: 'RUNTIME_MISSING',
      message: '被 runtimeDependsOn 引用，但未声明 runtime',
    })))
  }
  const order: Project[] = [...selected]

  const releaseLock = acquireLock(statePath(workspace, 'locks', 'instances.lock'))
  try {
    const instances = readInstances(workspace)
    const ports = readPorts(workspace)
    const persist = (): void => {
      writeInstances(workspace, instances)
      writePorts(workspace, ports)
    }

    const entries: StartEntry[] = []
    const toStart: Project[] = []

    // 1) 已运行实例处理（幂等 / --force 重启 / 清理陈旧记录）
    for (const project of order) {
      const existing = instances.instances[project.qualifiedId]
      if (existing && existing.pid !== null) {
        const info = sampleProcess(existing.pid)
        const alive = info.alive
        if (alive) {
          if (existing.source === 'dev') {
            if (options.force) {
              entries.push({
                projectId: project.qualifiedId,
                status: 'failed',
                pid: existing.pid,
                reason: '该工程正在前台 dev 会话中运行，请先到该终端按 Ctrl+C 停止',
              })
            } else {
              entries.push({
                projectId: project.qualifiedId,
                status: 'already-running',
                pid: existing.pid,
                port: existing.port,
                log: existing.logFile,
                reason: '正在前台 dev 会话中运行',
              })
            }
            continue
          }
          if (!options.force) {
            entries.push({
              projectId: project.qualifiedId,
              status: 'already-running',
              pid: existing.pid,
              port: existing.port,
              log: existing.logFile,
            })
            continue
          }
          // --force：先停掉旧后台实例
          const outcome = await stopInstance({ workspace, project, record: existing, context, force: false })
          if (outcome.status === 'refused' || outcome.status === 'failed') {
            entries.push({
              projectId: project.qualifiedId,
              status: 'failed',
              pid: existing.pid,
              reason: `无法停止已有实例：${outcome.reason ?? outcome.status}`,
            })
            continue
          }
          delete instances.instances[project.qualifiedId]
          delete ports.ports[project.qualifiedId]
          persist()
        } else {
          // 进程已不存在：清理陈旧记录后继续启动
          delete instances.instances[project.qualifiedId]
          delete ports.ports[project.qualifiedId]
          persist()
        }
      }
      toStart.push(project)
    }

    // 2) 可选构建：显式 tasks.start + 有 build 命令 + 未 --skip-build
    const ready: Project[] = []
    for (const project of toStart) {
      const explicitStart = project.tasks.start !== undefined
      const buildCommand = resolveCommand(project, 'build', 'dev')
      if (explicitStart && !options.skipBuild && buildCommand) {
        context.logger.info(`${project.qualifiedId}: 启动前构建（${buildCommand}）`)
        try {
          const record = await runTask(workspace, project, 'build', 'dev', {
            logger: context.logger,
            quiet: context.quiet,
            profile: context.profile,
          })
          if (record.status !== 'succeeded') {
            entries.push({
              projectId: project.qualifiedId,
              status: 'failed',
              reason: `构建失败（退出码 ${record.exitCode ?? 'null'}）`,
            })
            continue
          }
        } catch (error) {
          entries.push({
            projectId: project.qualifiedId,
            status: 'failed',
            reason: `构建失败：${(error as Error).message}`,
          })
          continue
        }
      }
      ready.push(project)
    }

    // 3) 端口预分配（fixed 被占即整体失败，不自动顺延；preferred 被占顺延）
    let assignments: Map<string, PortAssignment>
    try {
      assignments = await allocatePorts(ready)
    } catch (error) {
      for (const project of ready) {
        entries.push({ projectId: project.qualifiedId, status: 'failed', reason: (error as Error).message })
      }
      return finish(context, entries, order)
    }
    const built = buildDevServices(workspace, assignments, ready)

    // 4) 逐个后台启动 + 健康门禁
    for (const project of ready) {
      const command = resolveCommand(project, 'start', 'dev') ?? resolveCommand(project, 'dev', 'dev')
      if (!command) {
        entries.push({ projectId: project.qualifiedId, status: 'failed', reason: '没有 start / dev 命令' })
        continue
      }
      const assignment = assignments.get(project.qualifiedId)
      const port = assignment?.port ?? null
      const logFile = statePath(workspace, 'logs', 'start', `${project.repoId}__${project.id}.log`)
      ensureDir(path.dirname(logFile))

      const env = buildTaskEnv(project, 'dev', context.profile, {
        ...(port !== null ? { PORT: String(port), ORKIT_PORT: String(port) } : {}),
        ORKIT_SERVICES: built.envJson,
        ...(project.runtime?.basePath ? { ORKIT_BASE_PATH: project.runtime.basePath } : {}),
      })

      const startedAt = toLocalDateTimeString()
      const fd = fs.openSync(logFile, 'w')
      let child
      try {
        child = spawn(command, {
          cwd: project.absRoot,
          shell: true,
          detached: true,
          stdio: ['ignore', fd, fd],
          env,
        })
      } finally {
        fs.closeSync(fd)
      }
      child.on('error', () => undefined)
      child.unref()

      const pid = child.pid ?? null
      const sampledStart = sampleProcess(pid)
      const logRel = path.relative(workspace.root, logFile)
      const record: InstanceRecord = {
        projectId: project.qualifiedId,
        pid,
        port,
        command,
        startedAt,
        health: 'starting',
        source: 'start',
        mode: 'dev',
        logFile: logRel,
        pgid: sampledStart.pgid ?? pid,
        psLstart: sampledStart.lstart ?? undefined,
        psCommand: sampledStart.command ?? undefined,
      }
      instances.instances[project.qualifiedId] = record
      if (port !== null) {
        ports.ports[project.qualifiedId] = {
          port,
          pid,
          health: 'starting',
          updatedAt: toLocalDateTimeString(),
        }
      }
      persist()

      context.logger.info(
        `${project.qualifiedId} 后台启动: ${command}${port !== null ? ` (port ${port})` : ''}（pid ${pid ?? '-'}，日志 ${logRel}）`,
      )

      let healthy = false
      let failure = ''
      try {
        await waitForProjectHealth(project, port, {
          isAlive: () => pid !== null && isProcessAlive(pid),
          logger: context.logger,
        })
        healthy = true
      } catch (error) {
        failure = (error as Error).message
      }

      if (!healthy) {
        if (pid !== null) {
          signalGroupOrPid(pid, pid, 'SIGTERM')
          const exited = await waitForProcessExit(pid, 6000)
          if (!exited) {
            signalGroupOrPid(pid, pid, 'SIGKILL')
            await waitForProcessExit(pid, 2000)
          }
        }
        delete instances.instances[project.qualifiedId]
        delete ports.ports[project.qualifiedId]
        persist()
        entries.push({ projectId: project.qualifiedId, status: 'failed', pid, port, reason: failure })
        continue
      }

      const sampledRunning = sampleProcess(pid)
      record.health = 'running'
      record.pgid = sampledRunning.pgid ?? pid
      record.psLstart = sampledRunning.lstart ?? record.psLstart
      record.psCommand = sampledRunning.command ?? record.psCommand
      if (port !== null) {
        ports.ports[project.qualifiedId] = {
          port,
          pid,
          health: 'running',
          updatedAt: toLocalDateTimeString(),
        }
      }
      persist()
      entries.push({ projectId: project.qualifiedId, status: 'started', pid, port, log: logRel })
      context.logger.success(
        `${project.qualifiedId} 已就绪${port !== null ? `（port ${port}）` : ''}，pid ${pid ?? '-'}；停止请用 orkit stop`,
      )
    }

    // 保持 order 顺序输出
    return finish(context, entries, order)
  } finally {
    releaseLock()
  }
}

function finish(context: CommandContext, entries: StartEntry[], order: Project[]): CommandResult {
  const rank = new Map(order.map((project, index) => [project.qualifiedId, index]))
  entries.sort((a, b) => (rank.get(a.projectId) ?? 0) - (rank.get(b.projectId) ?? 0))
  const failures = entries.filter(entry => entry.status === 'failed')
  const counts = {
    started: entries.filter(entry => entry.status === 'started').length,
    alreadyRunning: entries.filter(entry => entry.status === 'already-running').length,
    failed: failures.length,
  }
  const data = { entries, counts }

  if (!context.json) {
    context.logger.info(
      formatTable(
        ['PROJECT', 'STATUS', 'PID', 'PORT', 'LOG / REASON'],
        entries.map(entry => [
          entry.projectId,
          entry.status,
          String(entry.pid ?? '-'),
          entry.port === undefined || entry.port === null ? '-' : String(entry.port),
          entry.status === 'failed' ? (entry.reason ?? '-') : (entry.log ?? entry.reason ?? '-'),
        ]),
      ),
    )
    if (failures.length === 0) {
      context.logger.success(
        `start 完成: ${counts.started} 启动 / ${counts.alreadyRunning} 已在运行（后台实例用 orkit stop 停止）`,
      )
    }
  }

  return {
    ok: failures.length === 0,
    exitCode: failures.length === 0 ? 0 : 1,
    data,
    error:
      failures.length === 0
        ? undefined
        : { code: 'START_FAILED', message: `${failures.length} 个工程启动失败`, details: failures },
  }
}
