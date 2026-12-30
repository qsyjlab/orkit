import { loadWorkspace, selectProjects } from '../config.ts'
import { buildLayers } from '../graph.ts'
import { normalizeMode } from '../mode.ts'
import { runTask } from '../tasks.ts'
import type { CommandContext, CommandResult } from '../context.ts'
import type { Mode } from '../types.ts'

export interface BuildOptions {
  /** 选择工程；默认空数组（全部工程）。 */
  projects: string[]
  /** 失败后继续执行无关分支；默认 false。 */
  continueOnError: boolean
  /** 跳过缓存读写；默认 false（Phase 0 无缓存）。 */
  noCache: boolean
  /** 模式名；默认 'prod'。 */
  mode?: string
}

export async function buildCommand(context: CommandContext, options: BuildOptions): Promise<CommandResult> {
  if (options.noCache) {
    context.logger.warn('--no-cache 在 Phase 0 无效：当前每次都执行构建，尚未引入缓存')
  }

  const workspace = await loadWorkspace(context.cwd)
  for (const warning of workspace.warnings) {
    context.logger.warn(warning)
  }

  const selected = selectProjects(workspace, options.projects)
  const order = buildLayers(workspace, selected).flat()
  const mode: Mode = normalizeMode(options.mode ?? 'prod')

  const succeeded: string[] = []
  const failed: Array<{ projectId: string; message: string }> = []
  const skipped: Array<{ projectId: string; reason: string }> = []
  const failedIds = new Set<string>()

  for (const project of order) {
    const blocked = project.dependsOn.filter(id => failedIds.has(id))
    if (blocked.length > 0) {
      skipped.push({ projectId: project.qualifiedId, reason: `依赖失败: ${blocked.join(', ')}` })
      continue
    }

    try {
      const record = await runTask(workspace, project, 'build', mode, {
        logger: context.logger,
        quiet: context.quiet,
        profile: context.profile,
      })
      if (record.status === 'succeeded') {
        succeeded.push(project.qualifiedId)
      } else {
        failed.push({ projectId: project.qualifiedId, message: `退出码 ${record.exitCode ?? 'null'}` })
        failedIds.add(project.qualifiedId)
      }
    } catch (error) {
      failed.push({ projectId: project.qualifiedId, message: (error as Error).message })
      failedIds.add(project.qualifiedId)
    }
  }

  const data = {
    succeeded,
    failed,
    skipped,
    counts: { succeeded: succeeded.length, failed: failed.length, skipped: skipped.length },
  }

  if (!context.json) {
    context.logger.success(
      `build 完成: ${succeeded.length} 成功 / ${failed.length} 失败 / ${skipped.length} 跳过`,
    )
  }

  return {
    ok: failed.length === 0,
    exitCode: failed.length === 0 ? 0 : 1,
    data,
    error:
      failed.length === 0
        ? undefined
        : { code: 'BUILD_FAILED', message: `${failed.length} 个工程构建失败`, details: failed },
  }
}
