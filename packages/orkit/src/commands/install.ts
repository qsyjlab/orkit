import { toLocalDateTimeString } from '../time.ts'
import fs from 'node:fs'

import { loadWorkspace, selectProjects } from '../config.ts'
import { normalizeMode } from '../mode.ts'
import { readJsonFile, statePath, writeStateJson } from '../state.ts'
import { computeInstallStamp, resolveCommand, runTask } from '../tasks.ts'
import type { CommandContext, CommandResult } from '../context.ts'
import type { Project } from '../types.ts'

export interface InstallOptions {
  /** 选择工程；默认空数组（全部工程）。 */
  projects: string[]
  /** 忽略安装戳强制重装；默认 false。 */
  force: boolean
  /** 模式名；默认 'prod'。 */
  mode?: string
}

interface InstallState {
  schemaVersion: 1
  stamp: string
  command: string
  lockfiles: Array<{ path: string; sha256: string | null }>
  toolchain: Record<string, string>
  updatedAt: string
  result: 'succeeded' | 'failed'
}

interface InstallEntry {
  projectId: string
  status: 'installed' | 'skipped' | 'failed'
  reason?: string
  durationMs?: number
}

export async function installCommand(context: CommandContext, options: InstallOptions): Promise<CommandResult> {
  const workspace = await loadWorkspace(context.cwd)
  for (const warning of workspace.warnings) {
    context.logger.warn(warning)
  }

  const selected = selectProjects(workspace, options.projects)
  const mode = normalizeMode(options.mode ?? 'prod')
  const groups = new Map<string, Project[]>()
  for (const project of selected) {
    const list = groups.get(project.repoId) ?? []
    list.push(project)
    groups.set(project.repoId, list)
  }

  const entries: InstallEntry[] = []
  const failures: Project[] = []

  const runGroup = async (projects: Project[]): Promise<void> => {
    for (const project of projects) {
      const command = resolveCommand(project, 'install', mode)
      if (!command) {
        entries.push({ projectId: project.qualifiedId, status: 'skipped', reason: '适配器无 install 任务' })
        continue
      }

      const file = statePath(workspace, 'state', 'install', `${project.repoId}__${project.id}.json`)
      const stamp = computeInstallStamp(project, command)
      const previous = readJsonFile<InstallState>(file)

      if (!options.force && previous && previous.stamp === stamp.stamp && previous.result === 'succeeded') {
        entries.push({ projectId: project.qualifiedId, status: 'skipped', reason: '安装戳未变' })
        context.logger.detail(`${project.qualifiedId} install 跳过（安装戳未变）`)
        continue
      }

      try {
        const record = await runTask(workspace, project, 'install', mode, {
          logger: context.logger,
          quiet: context.quiet,
          profile: context.profile,
        })
        const state: InstallState = {
          schemaVersion: 1,
          stamp: stamp.stamp,
          command,
          lockfiles: stamp.lockfiles,
          toolchain: stamp.toolchain,
          updatedAt: toLocalDateTimeString(),
          result: record.status === 'succeeded' ? 'succeeded' : 'failed',
        }
        fs.mkdirSync(`${workspace.root}/.orkit/state/install`, { recursive: true })
        writeStateJson(file, state)

        if (record.status === 'succeeded') {
          entries.push({ projectId: project.qualifiedId, status: 'installed', durationMs: record.durationMs })
        } else {
          entries.push({ projectId: project.qualifiedId, status: 'failed', reason: `退出码 ${record.exitCode}` })
          failures.push(project)
        }
      } catch (error) {
        entries.push({ projectId: project.qualifiedId, status: 'failed', reason: (error as Error).message })
        failures.push(project)
      }
    }
  }

  await Promise.all([...groups.values()].map(runGroup))

  const data = {
    entries,
    counts: {
      installed: entries.filter(entry => entry.status === 'installed').length,
      skipped: entries.filter(entry => entry.status === 'skipped').length,
      failed: failures.length,
    },
  }

  if (!context.json) {
    for (const entry of entries) {
      context.logger.info(
        `${entry.projectId}: ${entry.status}${entry.reason ? `（${entry.reason}）` : ''}`,
      )
    }
    context.logger.success(`install 完成: ${data.counts.installed} 安装 / ${data.counts.skipped} 跳过 / ${failures.length} 失败`)
  }

  return {
    ok: failures.length === 0,
    exitCode: failures.length === 0 ? 0 : 1,
    data,
    error:
      failures.length === 0
        ? undefined
        : {
            code: 'INSTALL_FAILED',
            message: `${failures.length} 个工程安装失败`,
            details: entries.filter(entry => entry.status === 'failed'),
          },
  }
}
