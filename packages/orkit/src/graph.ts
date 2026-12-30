import { ConfigError } from './errors.ts'
import { globFiles } from './fs-utils.ts'
import { sha256String, stableStringify } from './hash.ts'
import type { Logger } from './output.ts'
import { resolveCommand } from './tasks.ts'
import type { Mode, NodeSpec, Project, TaskName, Workspace } from './types.ts'

export function dependencyClosure(
  workspace: Workspace,
  projects: Project[],
  field: 'dependsOn' | 'runtimeDependsOn',
): Project[] {
  const result = new Map<string, Project>()
  const queue = [...projects]

  while (queue.length > 0) {
    const project = queue.shift()
    if (!project || result.has(project.qualifiedId)) {
      continue
    }
    result.set(project.qualifiedId, project)
    for (const dependencyId of project[field]) {
      const dependency = workspace.byId.get(dependencyId)
      if (dependency) {
        queue.push(dependency)
      }
    }
  }
  return [...result.values()]
}

/** Kahn 分层；返回分层结果与无法排序的剩余节点（环）。 */
function layersOf(projects: Project[], field: 'dependsOn' | 'runtimeDependsOn'): {
  layers: Project[][]
  remaining: Project[]
} {
  const byId = new Map(projects.map(project => [project.qualifiedId, project]))
  const pending = new Map(projects.map(project => [project.qualifiedId, project]))
  const layers: Project[][] = []

  while (pending.size > 0) {
    const layer = [...pending.values()]
      .filter(project => project[field].every(dependencyId => !byId.has(dependencyId) || !pending.has(dependencyId)))
      .sort((a, b) => a.qualifiedId.localeCompare(b.qualifiedId))

    if (layer.length === 0) {
      break
    }
    layers.push(layer)
    for (const project of layer) {
      pending.delete(project.qualifiedId)
    }
  }

  return { layers, remaining: [...pending.values()].sort((a, b) => a.qualifiedId.localeCompare(b.qualifiedId)) }
}

export function buildLayers(workspace: Workspace, selected: Project[]): Project[][] {
  const set = dependencyClosure(workspace, selected, 'dependsOn')
  const { layers, remaining } = layersOf(set, 'dependsOn')

  if (remaining.length > 0) {
    throw new ConfigError('构建图存在环', [
      {
        path: 'projects',
        code: 'GRAPH_CYCLE',
        message: `无法排序的工程: ${remaining.map(project => project.qualifiedId).join(', ')}`,
      },
    ])
  }

  void workspace
  return layers
}

export function buildOrder(workspace: Workspace, selected: Project[]): Project[] {
  return buildLayers(workspace, selected).flat()
}

export interface RuntimePlan {
  /** 可拓扑排序的运行层；层内并行。 */
  layers: Project[][]
  /** 无法排序的环节点；默认空数组，均已声明 cyclePolicy。 */
  cycle: Project[]
}

export function runtimeLayers(workspace: Workspace, selected: Project[]): RuntimePlan {
  const set = dependencyClosure(workspace, selected, 'runtimeDependsOn')
  const { layers, remaining } = layersOf(set, 'runtimeDependsOn')

  if (remaining.length > 0) {
    const blocked = remaining.filter(project => !project.runtime?.cyclePolicy)
    if (blocked.length > 0) {
      throw new ConfigError('运行图存在环且未声明 cyclePolicy', [
        {
          path: 'projects',
          code: 'RUNTIME_CYCLE',
          message: `环上工程必须声明 runtime.cyclePolicy: ${blocked.map(project => project.qualifiedId).join(', ')}`,
        },
      ])
    }
    layers.push(remaining)
  }

  void workspace
  return { layers, cycle: remaining }
}

export function countInputs(project: Project): number {
  const files = new Set<string>()
  for (const pattern of project.inputs) {
    const matches = globFiles(
      project.absRoot,
      pattern,
      entry => entry.split(/[\\/]/).some(segment => segment === 'node_modules' || segment === '.git'),
    )
    for (const match of matches) {
      files.add(match)
    }
  }
  return files.size
}

export function makeNode(project: Project, task: TaskName, mode: Mode): NodeSpec {
  return {
    nodeId: `${project.qualifiedId}:${task}`,
    projectId: project.qualifiedId,
    repoId: project.repoId,
    project,
    task,
    command: resolveCommand(project, task, mode),
    dependsOn: project.dependsOn.map(dependencyId => `${dependencyId}:build`),
    inputsCount: countInputs(project),
  }
}

export function computeGraphHash(nodes: NodeSpec[]): string {
  return sha256String(
    stableStringify(
      nodes
        .map(node => ({ nodeId: node.nodeId, command: node.command, dependsOn: node.dependsOn }))
        .sort((a, b) => a.nodeId.localeCompare(b.nodeId)),
    ),
  )
}

export function printLayers(logger: Logger, layers: Project[][]): void {
  layers.forEach((layer, index) => {
    logger.info(`第 ${index + 1} 层: ${layer.map(project => project.qualifiedId).join(', ')}`)
  })
}
