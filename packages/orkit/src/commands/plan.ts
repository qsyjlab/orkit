import { loadWorkspace, selectProjects } from '../config.ts'
import { UsageError } from '../errors.ts'
import { buildLayers, computeGraphHash, makeNode } from '../graph.ts'
import { normalizeMode } from '../mode.ts'
import { formatTable } from '../table.ts'
import type { CommandContext, CommandResult } from '../context.ts'
import type { Mode, NodeSpec, TaskName } from '../types.ts'

export interface PlanOptions {
  /** 选择工程；默认空数组（全部工程）。 */
  projects: string[]
  /** 任务名；默认 ['build']。 */
  tasks: TaskName[]
  /** 是否只选受影响工程；默认 false（Phase 0 未实现）。 */
  affected: boolean
  /** affected 的变更基线；默认无。 */
  since?: string
  /** 模式名；默认 'prod'。 */
  mode?: string
}

export async function planCommand(context: CommandContext, options: PlanOptions): Promise<CommandResult> {
  if (options.affected) {
    throw new UsageError('--affected 在 Phase 0 尚未实现（计划 Phase 1）')
  }
  if (options.since) {
    throw new UsageError('--since 需要配合 --affected 使用，Phase 0 尚未实现')
  }

  const workspace = await loadWorkspace(context.cwd)
  for (const warning of workspace.warnings) {
    context.logger.warn(warning)
  }

  const selected = selectProjects(workspace, options.projects)
  const mode: Mode = normalizeMode(options.mode ?? 'prod')
  const tasks = options.tasks.length > 0 ? options.tasks : (['build'] as TaskName[])

  const layers = buildLayers(workspace, selected)
  const order = layers.flat()
  const orderIds = new Set(order.map(project => project.qualifiedId))

  const nodes: NodeSpec[] = []
  for (const project of order) {
    for (const task of tasks) {
      if (task !== 'build' && !selected.includes(project)) {
        continue
      }
      nodes.push(makeNode(project, task, mode))
    }
  }

  for (const project of selected) {
    if (!orderIds.has(project.qualifiedId)) {
      nodes.push(makeNode(project, 'build', mode))
    }
  }

  const excluded = workspace.projects
    .filter(project => !orderIds.has(project.qualifiedId) && !selected.includes(project))
    .map(project => ({ projectId: project.qualifiedId, reason: '未选中' }))

  const graphHash = computeGraphHash(nodes)

  const data = {
    workspace: {
      root: workspace.root,
      configPath: workspace.configPath,
      repoCount: workspace.repos.length,
      projectCount: workspace.projects.length,
      profile: context.profile,
    },
    mode,
    tasks,
    nodes: nodes.map(node => ({
      nodeId: node.nodeId,
      command: node.command,
      dependsOn: node.dependsOn,
      inputs: node.inputsCount,
      cache: 'unknown',
    })),
    layers: layers.map(layer => layer.map(project => `${project.qualifiedId}:build`)),
    excluded,
    graphHash,
    manifestHash: workspace.manifestHash,
  }

  if (context.json) {
    return { ok: true, exitCode: 0, data }
  }

  context.logger.info(
    `工作区 ${workspace.root}（${workspace.repos.length} 个仓库 / ${workspace.projects.length} 个工程）`,
  )
  context.logger.info(`配置 ${workspace.configPath}；profile=${context.profile}；mode=${mode}`)

  const rows = nodes.map(node => [
    node.nodeId,
    node.command ?? '(无)',
    node.dependsOn.length > 0 ? node.dependsOn.join(',') : '-',
    String(node.inputsCount),
    'unknown',
  ])
  context.logger.info(`节点:\n${formatTable(['NODE', 'COMMAND', 'DEPENDS', 'INPUTS', 'CACHE'], rows)}`)

  context.logger.info('执行顺序:')
  layers.forEach((layer, index) => {
    context.logger.info(`  ${index + 1}. ${layer.map(project => project.qualifiedId).join(', ')}`)
  })
  if (excluded.length > 0) {
    context.logger.info(`未选中: ${excluded.map(item => item.projectId).join(', ')}`)
  }
  context.logger.detail(`graph=${graphHash} manifest=${workspace.manifestHash}`)

  return { ok: true, exitCode: 0, data }
}
