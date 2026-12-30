/**
 * 单个后台实例的停止逻辑（`orkit stop` 与 `orkit start --force` 共用）。
 *
 * 安全顺序：
 * 1. 采样进程并校验身份（pid 存活 + lstart + command）；已退出 → cleaned；不一致 → refused（不动它）
 * 2. 工程声明了 `tasks.stop` 时先执行它（优雅停）；否则直接发信号
 * 3. 信号：SIGTERM → 等待 6s → SIGKILL → 等待 2s；仍存活记 failed
 */
import type { CommandContext } from './context.ts'
import { isProcessAlive } from './lock.ts'
import { evaluateInstance, sampleProcess, signalGroupOrPid, waitForProcessExit } from './process-info.ts'
import { resolveCommand, runTask } from './tasks.ts'
import type { InstanceRecord, Project, Workspace } from './types.ts'

export type StopStatus = 'stopped' | 'killed' | 'cleaned' | 'refused' | 'failed'

export interface StopOutcome {
  projectId: string
  status: StopStatus
  pid: number | null
  reason?: string
}

export interface StopInstanceParams {
  workspace: Workspace
  project?: Project
  record: InstanceRecord
  context: CommandContext
  force: boolean
}

export async function stopInstance(params: StopInstanceParams): Promise<StopOutcome> {
  const { workspace, project, record, context, force } = params
  const info = sampleProcess(record.pid)
  const check = evaluateInstance(record, info, force)

  if (check.verdict === 'exited') {
    return { projectId: record.projectId, status: 'cleaned', pid: record.pid, reason: '进程已不存在，已清理陈旧记录' }
  }
  if (check.verdict === 'mismatch') {
    return { projectId: record.projectId, status: 'refused', pid: record.pid, reason: check.reason }
  }

  const pid = record.pid as number
  const pgid = info.pgid ?? record.pgid ?? null

  // 优雅停：工程可选声明 tasks.stop（如发送管理端口 shutdown 请求）
  if (project?.tasks?.stop && !force) {
    const stopCommand = resolveCommand(project, 'stop', 'dev')
    if (stopCommand) {
      context.logger.info(`${record.projectId}: 执行 tasks.stop（${stopCommand}）`)
      try {
        await runTask(workspace, project, 'stop', 'dev', {
          logger: context.logger,
          quiet: context.quiet,
          profile: context.profile,
        })
      } catch (error) {
        context.logger.warn(`tasks.stop 执行失败（回退到进程信号）: ${(error as Error).message}`)
      }
      if (await waitForProcessExit(pid, 6000)) {
        return { projectId: record.projectId, status: 'stopped', pid, reason: 'tasks.stop 已停止进程' }
      }
      context.logger.warn(`${record.projectId}: tasks.stop 后进程仍存活，改用信号停止`)
    }
  }

  signalGroupOrPid(pid, pgid, 'SIGTERM')
  if (await waitForProcessExit(pid, 6000)) {
    return { projectId: record.projectId, status: 'stopped', pid }
  }

  signalGroupOrPid(pid, pgid, 'SIGKILL')
  const exited = await waitForProcessExit(pid, 2000)
  if (!exited && isProcessAlive(pid)) {
    return { projectId: record.projectId, status: 'failed', pid, reason: 'SIGKILL 后进程仍存活' }
  }
  return { projectId: record.projectId, status: 'killed', pid, reason: 'SIGTERM 超时后已 SIGKILL' }
}
