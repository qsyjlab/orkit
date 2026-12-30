/**
 * `orkit stop`：停止由 `orkit start` 启动的后台常驻实例。
 *
 * - 默认停止全部后台实例；`--project <id...>` 只停指定工程；
 * - 只处理 `.orkit/state/instances.json` 中 `source = start` 的记录：
 *   前台 `dev` 会话的实例由所在终端 Ctrl+C 管理（这里只提示、不发信号）；外部进程不在记录内，不触碰；
 * - 每个实例停止前做身份校验（pid 存活 + 启动时间 + 命令行）；不一致默认拒绝，`--force` 才强制；
 * - 默认 SIGTERM → 6s → SIGKILL；工程声明了 `tasks.stop` 时先执行它；
 * - 停止后清理实例记录与端口租约；进程已不在的记录直接清理（cleaned）。
 */
import { acquireLock } from '../lock.ts'
import { loadWorkspace } from '../config.ts'
import { ensureStateLayout, readInstances, readPorts, statePath, writeInstances, writePorts } from '../state.ts'
import { formatTable } from '../table.ts'
import { stopInstance } from '../instance-ops.ts'
import type { StopStatus } from '../instance-ops.ts'
import type { CommandContext, CommandResult } from '../context.ts'

export interface StopOptions {
  /** 选择工程；默认空数组（全部后台实例）。 */
  projects: string[]
  /** 跳过身份校验强制停止（pid 被复用风险自负）。 */
  force: boolean
}

interface StopEntry {
  projectId: string
  status: StopStatus | 'skipped' | 'not-running'
  pid?: number | null
  reason?: string
}

export async function stopCommand(context: CommandContext, options: StopOptions): Promise<CommandResult> {
  const workspace = await loadWorkspace(context.cwd)
  for (const warning of workspace.warnings) {
    context.logger.warn(warning)
  }
  ensureStateLayout(workspace)

  const releaseLock = acquireLock(statePath(workspace, 'locks', 'instances.lock'))
  try {
    const instances = readInstances(workspace)
    const ports = readPorts(workspace)
    const persist = (): void => {
      writeInstances(workspace, instances)
      writePorts(workspace, ports)
    }

    // 解析 --project：支持全限定 id 与唯一短名；配置中已不存在的 id 原样作为 key 尝试
    const targets: string[] =
      options.projects.length > 0
        ? options.projects.map(id => {
            const direct = workspace.byId.get(id)
            if (direct) {
              return direct.qualifiedId
            }
            const short = workspace.projects.filter(project => project.id === id)
            return short.length === 1 ? short[0].qualifiedId : id
          })
        : Object.keys(instances.instances)

    const entries: StopEntry[] = []
    for (const key of targets) {
      const record = instances.instances[key]
      if (!record) {
        entries.push({ projectId: key, status: 'not-running', reason: '没有运行实例记录' })
        continue
      }
      if (record.source === 'dev') {
        entries.push({
          projectId: key,
          status: 'skipped',
          pid: record.pid,
          reason: '属于前台 dev 会话，请到该终端按 Ctrl+C 停止',
        })
        continue
      }

      const project = workspace.byId.get(key)
      const outcome = await stopInstance({ workspace, project, record, context, force: options.force })
      if (outcome.status !== 'refused' && outcome.status !== 'failed') {
        delete instances.instances[key]
        delete ports.ports[key]
        persist()
      }
      entries.push({ projectId: key, status: outcome.status, pid: outcome.pid, reason: outcome.reason })
    }

    const counts = {
      stopped: entries.filter(entry => entry.status === 'stopped' || entry.status === 'killed').length,
      killed: entries.filter(entry => entry.status === 'killed').length,
      cleaned: entries.filter(entry => entry.status === 'cleaned').length,
      skipped: entries.filter(entry => entry.status === 'skipped').length,
      refused: entries.filter(entry => entry.status === 'refused').length,
      failed: entries.filter(entry => entry.status === 'failed').length,
    }
    const failures = entries.filter(entry => entry.status === 'refused' || entry.status === 'failed')
    const data = { entries, counts }

    if (!context.json) {
      for (const entry of entries) {
        context.logger.info(
          `${entry.projectId}: ${entry.status}${entry.pid !== undefined && entry.pid !== null ? `（pid ${entry.pid}）` : ''}${entry.reason ? ` — ${entry.reason}` : ''}`,
        )
      }
      if (entries.length > 0) {
        context.logger.info(
          formatTable(
            ['PROJECT', 'STATUS', 'PID', 'REASON'],
            entries.map(entry => [
              entry.projectId,
              entry.status,
              String(entry.pid ?? '-'),
              entry.reason ?? '-',
            ]),
          ),
        )
      }
      if (failures.length === 0) {
        context.logger.success(
          `stop 完成: ${counts.stopped} 停止 / ${counts.cleaned} 清理${counts.skipped > 0 ? ` / ${counts.skipped} 跳过（dev 会话）` : ''}`,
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
          : {
              code: 'STOP_FAILED',
              message: `${failures.length} 个实例未能停止`,
              details: failures,
            },
    }
  } finally {
    releaseLock()
  }
}
