/**
 * `orkit micro plan`：微前端只读诊断（原生模型，0.3.0）。
 *
 * 只读取 `orkit.config.ts` 中带 `runtime.role` 的工程（master / micro）：
 * - PLANNED：配置声明的端口（fixed / preferred / range 起点；未声明为 `-`）；
 * - LIVE：当前 dev 会话租约（`.orkit/state/ports.json`，pid 存活才算）；
 * - ENTRY：浏览器入口（基座 = 自身端口 + basePath；微应用 = 基座端口 + entryPath）。
 *
 * 只读：不探测端口、不写状态、不启动进程。
 */
import { loadWorkspace, resolveEntryProject } from '../config.ts'
import { ConfigError } from '../errors.ts'
import { isProcessAlive } from '../lock.ts'
import { formatTable } from '../table.ts'
import type { CommandContext, CommandResult } from '../context.ts'
import { resolveCommand } from '../tasks.ts'
import { readPorts } from '../state.ts'
import type { Project, Workspace } from '../types.ts'

export interface MicroPlanApp {
  app: string
  role: 'master' | 'micro'
  dir: string
  command: string
  prefix: string | null
  /** 配置声明的端口（fixed / preferred / range 起点）；未声明端口为 null */
  plannedPort: number | null
  /** 当前运行中的端口（来自 dev 租约） */
  livePort: number | null
  entryUrl: string | null
}

export interface MicroPlanData {
  source: 'native'
  configPath: string
  root: string
  apps: MicroPlanApp[]
  warnings: string[]
}

export async function microPlanCommand(context: CommandContext): Promise<CommandResult> {
  const workspace = await loadWorkspace(context.cwd)
  const warnings = [...workspace.warnings]

  const microProjects = workspace.projects.filter(
    project => project.runtime?.role === 'master' || project.runtime?.role === 'micro',
  )
  if (microProjects.length === 0) {
    throw new ConfigError('没有微前端工程', [
      {
        path: 'projects',
        code: 'MICRO_APPS_MISSING',
        message: '至少需要一个 runtime.role=master 的工程（微应用需 runtime.role=micro）',
      },
    ])
  }
  const master = microProjects.find(project => project.runtime?.role === 'master')
  if (!master) {
    throw new ConfigError('微前端配置缺少主应用', [
      {
        path: 'projects',
        code: 'MICRO_MASTER_MISSING',
        message: '没有 runtime.role=master 的工程；微应用无法确定浏览器入口',
      },
    ])
  }

  const leases = readPorts(workspace).ports
  const livePortOf = (project: Project): number | null => {
    const lease = leases[project.qualifiedId]
    if (!lease || lease.pid === null || !isProcessAlive(lease.pid)) {
      return null
    }
    return lease.port
  }
  const plannedPortOf = (project: Project): number | null => {
    const config = project.runtime?.port
    if (!config) {
      return null
    }
    if ('fixed' in config) return config.fixed
    if ('preferred' in config) return config.preferred
    return config.range[0]
  }

  const masterPort = livePortOf(master) ?? plannedPortOf(master)
  const ordered = [
    master,
    ...microProjects.filter(project => project !== master).sort((a, b) => a.qualifiedId.localeCompare(b.qualifiedId)),
  ]

  const apps: MicroPlanApp[] = ordered.map(project => {
    const runtime = project.runtime
    const isMaster = runtime?.role === 'master'
    let entryUrl: string | null = null
    if (masterPort !== null) {
      if (isMaster) {
        entryUrl = `http://127.0.0.1:${masterPort}${runtime?.basePath ?? ''}`
      } else if (runtime?.entryPath) {
        entryUrl = `http://127.0.0.1:${masterPort}${runtime.entryPath}`
      }
    }
    const command = resolveCommand(project, 'dev', 'dev') ?? resolveCommand(project, 'start', 'dev') ?? '(无)'
    return {
      app: project.qualifiedId,
      role: isMaster ? 'master' : 'micro',
      dir: project.root,
      command,
      prefix: runtime?.entryPrefix ?? null,
      plannedPort: plannedPortOf(project),
      livePort: livePortOf(project),
      entryUrl,
    }
  })

  const data: MicroPlanData = {
    source: 'native',
    configPath: workspace.configPath,
    root: workspace.root,
    apps,
    warnings,
  }

  if (context.json) {
    return { ok: true, exitCode: 0, data }
  }

  context.logger.info(`微前端配置 ${data.configPath}（source=native）`)
  context.logger.info(`仓库根 ${data.root}；端口由 orkit dev 统一分配并注入 PORT / ORKIT_SERVICES`)
  context.logger.info(
    formatTable(
      ['APP', 'ROLE', 'DIR', 'COMMAND', 'PLANNED', 'LIVE', 'ENTRY'],
      apps.map(app => [
        app.app,
        app.role,
        app.dir,
        app.command,
        app.plannedPort === null ? '-' : String(app.plannedPort),
        app.livePort === null ? '-' : String(app.livePort),
        app.entryUrl ?? '-',
      ]),
    ),
  )
  for (const warning of warnings) {
    context.logger.warn(warning)
  }

  return { ok: true, exitCode: 0, data }
}

/** 供测试/诊断：解析某微应用的入口工程（找不到返回 null）。 */
export function entryProjectOf(workspace: Workspace, project: Project): Project | null {
  return resolveEntryProject(workspace, project)
}
