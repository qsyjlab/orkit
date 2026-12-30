/**
 * `orkit restart`：停止由 `orkit start` 启动的后台实例并重新启动（stop + start）。
 *
 * - 仅管理后台实例（source=start）；前台 dev 会话的实例会被 stop 跳过（skip），start 会报告 already-running；
 * - `--force` 透传给 stop（跳过身份校验）与 start（强制重启）；
 * - 任一实例 stop 失败（refused/failed）时不执行 start，避免状态错乱。
 */
import { startCommand } from './start.ts'
import { stopCommand } from './stop.ts'
import type { StartOptions } from './start.ts'
import type { CommandContext, CommandResult } from '../context.ts'

export interface RestartOptions {
  projects: string[]
  skipBuild: boolean
  force: boolean
}

export async function restartCommand(context: CommandContext, options: RestartOptions): Promise<CommandResult> {
  const stopResult = await stopCommand(context, { projects: options.projects, force: options.force })
  if (stopResult.exitCode !== 0) {
    return {
      ok: false,
      exitCode: stopResult.exitCode,
      data: { stop: stopResult.data },
      error: stopResult.error ?? { code: 'RESTART_FAILED', message: '停止阶段失败，未执行启动' },
    }
  }

  const startOptions: StartOptions = {
    projects: options.projects,
    skipBuild: options.skipBuild,
    force: false,
  }
  const startResult = await startCommand(context, startOptions)
  return {
    ok: startResult.ok,
    exitCode: startResult.exitCode,
    data: { stop: stopResult.data, start: startResult.data },
    error: startResult.error,
  }
}
