import { toLocalDateTimeString } from './time.ts'
import fs from 'node:fs'
import path from 'node:path'

import { defaultCommand } from './adapters.ts'
import { ExecutionError } from './errors.ts'
import { sha256File, sha256String, stableStringify } from './hash.ts'
import type { Logger } from './output.ts'
import { runShell } from './process.ts'
import { statePath, taskStateFile, writeTaskRecord } from './state.ts'
import type {
  CommandSpec,
  EnvMap,
  Mode,
  Project,
  TaskName,
  TaskOverride,
  TaskOverrideObject,
  TaskRecord,
  Workspace,
} from './types.ts'
import { ensureDir } from './fs-utils.ts'

export function taskNodeId(project: Project, task: TaskName): string {
  return `${project.qualifiedId}:${task}`
}

export function resolveCommand(project: Project, task: TaskName, mode: Mode): string | null {
  const override = project.tasks[task]
  if (override !== undefined) {
    const spec = isTaskObject(override) ? override.command : override
    const command = commandFromSpec(spec, mode)
    if (command) {
      return command
    }
  }
  return defaultCommand(project.kind, task, project.absRoot)
}

function isTaskObject(value: TaskOverride): value is TaskOverrideObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'command' in value
}

function commandFromSpec(spec: CommandSpec, mode: Mode): string | null {
  if (typeof spec === 'string') {
    return spec.trim() || null
  }
  const value = spec[mode] ?? spec.default
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export interface RunTaskOptions {
  /** 日志器；必填。 */
  logger: Logger
  /** 是否静默子进程输出；默认 false。 */
  quiet?: boolean
  /** 超时毫秒；默认不超时。 */
  timeoutMs?: number
  /** profile 名；默认等于 mode。 */
  profile?: string
  /** 附加环境变量（dev 注入端口等）；默认无。 */
  env?: NodeJS.ProcessEnv
  /** 自定义日志文件；默认 .orkit/logs/<task>/<repo>__<project>__<task>.log。 */
  logFile?: string
  /** 执行目录覆盖；默认工程根（snapshot 发布在仓库根执行构建）。 */
  cwd?: string
}

/**
 * 解析任务级执行设置（来自 TaskOverrideObject 的 cwd/env/timeoutMs 与调用方 options）。
 *
 * 优先级：调用方显式 options > 任务覆盖 > 工程默认。
 * - cwd：override.cwd 相对工程根解析；options.cwd 为绝对/最终目录（如 snapshot 在仓库根执行）
 * - env：process.env + 工程 env.defaults → override.env（null 删除）→ options.env（框架注入，最高）
 * - timeoutMs：options.timeoutMs ?? override.timeoutMs ?? 0（不超时）
 * - mode/profile 仅用于注入 ORKIT_MODE/ORKIT_PROFILE
 */
export function resolveTaskExecution(
  project: Project,
  task: TaskName,
  options: { cwd?: string; env?: NodeJS.ProcessEnv; profile?: string; mode?: string; timeoutMs?: number } = {},
): { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number | undefined } {
  const override = taskObject(project, task)
  const cwd = options.cwd ?? (override?.cwd ? path.resolve(project.absRoot, override.cwd) : project.absRoot)
  const env = buildTaskEnv(project, options.mode ?? 'dev', options.profile ?? 'dev', undefined)
  applyEnvMap(env, override?.env)
  if (options.env) {
    Object.assign(env, options.env)
  }
  return { cwd, env, timeoutMs: options.timeoutMs ?? override?.timeoutMs }
}

function applyEnvMap(env: NodeJS.ProcessEnv, values: EnvMap | undefined): void {
  for (const [key, value] of Object.entries(values ?? {})) {
    if (value === null) {
      delete env[key]
    } else {
      env[key] = String(value)
    }
  }
}

function taskObject(project: Project, task: TaskName): TaskOverrideObject | undefined {
  const override = project.tasks[task]
  return override !== undefined && isTaskObject(override) ? override : undefined
}

export async function runTask(
  workspace: Workspace,
  project: Project,
  task: TaskName,
  mode: Mode,
  options: RunTaskOptions,
): Promise<TaskRecord> {
  const command = resolveCommand(project, task, mode)
  if (!command) {
    throw new ExecutionError('TASK_MISSING', `工程 ${project.qualifiedId} 没有可用的 ${task} 命令`)
  }

  const nodeId = taskNodeId(project, task)
  const logFile =
    options.logFile ??
    statePath(workspace, 'logs', task, `${project.repoId}__${project.id}__${task}.log`)

  ensureDir(path.dirname(taskStateFile(workspace, nodeId)))

  // 任务级 cwd/env/timeoutMs 覆盖生效；调用方 options 优先级最高
  const execution = resolveTaskExecution(project, task, {
    cwd: options.cwd,
    env: options.env,
    profile: options.profile ?? mode,
    mode,
    timeoutMs: options.timeoutMs,
  })

  options.logger.info(`${project.qualifiedId}:${task} 执行 ${command}`)
  const startedAt = toLocalDateTimeString()

  const result = await runShell({
    command,
    cwd: execution.cwd,
    env: execution.env,
    logFile,
    prefix: project.qualifiedId,
    timeoutMs: execution.timeoutMs,
    logger: options.quiet ? undefined : options.logger,
  })

  const record: TaskRecord = {
    schemaVersion: 1,
    nodeId,
    task,
    command,
    status: result.code === 0 ? 'succeeded' : 'failed',
    exitCode: result.code,
    startedAt,
    durationMs: result.durationMs,
    logFile,
  }
  writeTaskRecord(workspace, record)

  return record
}

export function buildTaskEnv(
  project: Project,
  mode: Mode,
  profile: string,
  extra?: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }

  for (const [key, value] of Object.entries(project.env.defaults ?? {})) {
    if (value === null) {
      delete env[key]
    } else {
      env[key] = String(value)
    }
  }

  for (const key of project.env.required ?? []) {
    if (!env[key]) {
      throw new ExecutionError('ENV_MISSING', `工程 ${project.qualifiedId} 缺少必填环境变量: ${key}`)
    }
  }

  env.ORKIT_MODE = mode
  env.ORKIT_PROFILE = profile
  env.ORKIT_PROJECT = project.qualifiedId

  return { ...env, ...extra }
}

export interface InstallStamp {
  /** 安装戳：命令 + 锁文件内容 + 工具链的哈希。 */
  stamp: string
  /** 参与戳计算的安装命令。 */
  command: string
  /** 锁文件及其 sha256；文件不存在时 sha256 为 null。 */
  lockfiles: Array<{ path: string; sha256: string | null }>
  /** 工具链指纹；默认包含 node 版本。 */
  toolchain: Record<string, string>
}

export function computeInstallStamp(project: Project, command: string): InstallStamp {
  const lockfiles = project.lockfiles.map(lockfile => {
    const absPath = path.resolve(project.absRoot, lockfile)
    const exists = fs.existsSync(absPath) && fs.statSync(absPath).isFile()
    return {
      path: lockfile,
      sha256: exists ? sha256File(absPath) : null,
    }
  })
  const toolchain = { node: process.version }
  const stamp = sha256String(stableStringify({ command, lockfiles, toolchain }))
  return { stamp, command, lockfiles, toolchain }
}
