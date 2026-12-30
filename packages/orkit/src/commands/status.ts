import { formatLocalDateTime, formatRelativeTime, timezoneLabel } from '../time.ts'
import fs from 'node:fs'
import path from 'node:path'

import { loadWorkspace, resolveVersion } from '../config.ts'
import { normalizeMode, resolveReleaseRoot } from '../mode.ts'
import { formatTable } from '../table.ts'
import {
  readInstances,
  readPorts,
  readReleaseManifest,
  readTaskRecord,
  taskStateFile,
} from '../state.ts'
import type { CommandContext, CommandResult } from '../context.ts'
import type { Project } from '../types.ts'

export interface StatusOptions {
  /** 选择工程；默认空数组（全部工程）。 */
  projects: string[]
  /** 查看哪个模式的发布归档；默认 'prod'。 */
  mode?: string
}

export async function statusCommand(context: CommandContext, options: StatusOptions): Promise<CommandResult> {
  const workspace = await loadWorkspace(context.cwd)
  for (const warning of workspace.warnings) {
    context.logger.warn(warning)
  }

  const mode = normalizeMode(options.mode ?? 'prod')
  const instances = readInstances(workspace)
  const ports = readPorts(workspace)
  const releaseRoot = resolveReleaseRoot(workspace, mode)
  const manifest = readReleaseManifest(releaseRoot)

  const projects = options.projects.length > 0
    ? workspace.projects.filter(project => options.projects.includes(project.qualifiedId) || options.projects.includes(project.id))
    : workspace.projects

  const rows = projects.map(project => {
    const version = resolveVersion(workspace, project) ?? '-'
    const build = readTaskRecord(workspace, `${project.qualifiedId}:build`)
    const instance = instances.instances[project.qualifiedId]
    const lease = ports.ports[project.qualifiedId]
    const released = Array.isArray(manifest?.projects)
      ? manifest.projects.find(item => item.id === project.qualifiedId)
      : undefined

    return {
      projectId: project.qualifiedId,
      kind: project.kind,
      version,
      lastBuild: build
        ? {
            status: build.status,
            startedAt: build.startedAt,
            durationMs: build.durationMs,
            logFile: build.logFile ?? taskStateFile(workspace, build.nodeId),
          }
        : null,
      instance: instance
        ? { port: instance.port, health: instance.health, pid: instance.pid, source: instance.source ?? 'dev' }
        : lease
          ? { port: lease.port, health: lease.health, pid: lease.pid, source: 'lease' }
          : null,
      release: released?.version ?? readCurrentVersion(releaseRoot, project) ?? '-',
      deploy: '-',
    }
  })

  const data = {
    workspace: { root: workspace.root, configPath: workspace.configPath },
    mode,
    release: manifest
      ? { releaseId: manifest.releaseId, mode: manifest.mode, status: manifest.status, createdAt: manifest.createdAt }
      : null,
    projects: rows,
  }

  if (context.json) {
    return { ok: true, exitCode: 0, data }
  }

  const tableRows = rows.map(row => [
    row.projectId,
    row.kind,
    row.version,
    row.lastBuild
      ? `${formatLocalDateTime(row.lastBuild.startedAt)}（${formatRelativeTime(row.lastBuild.startedAt) || '—'}） ${row.lastBuild.status}`
      : '-',
    row.instance
      ? `:${row.instance.port ?? '-'} ${row.instance.health}${row.instance.source ? ` (${row.instance.source})` : ''}`
      : '-',
    row.release,
    row.deploy,
  ])

  context.logger.info(
    `工作区 ${workspace.root}；mode=${mode}${manifest ? `；最近发布 ${manifest.releaseId} (${manifest.status})` : ''}；时间均为本地时间（${timezoneLabel()}）`,
  )
  context.logger.info(
    formatTable(['PROJECT', 'KIND', 'VERSION', 'LAST BUILD', 'INSTANCE', 'RELEASE', 'DEPLOY'], tableRows),
  )

  return { ok: true, exitCode: 0, data }
}

function readCurrentVersion(releaseRoot: string, project: Project): string | null {
  const current = path.join(releaseRoot, project.id, 'current')
  try {
    return fs.readlinkSync(current).replace(/\/$/, '')
  } catch {
    return null
  }
}
