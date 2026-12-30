import fs from 'node:fs'
import path from 'node:path'

import { ConfigError, UsageError } from './errors.ts'
import { atomicWriteJson } from './fs-utils.ts'
import type { Project, Workspace } from './types.ts'

/** semver 递增类型。 */
export type BumpType = 'patch' | 'minor' | 'major'

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/
const NODE_KINDS = new Set(['vite-app', 'node-lib', 'script'])

export function isSemver(value: string): boolean {
  return SEMVER.test(value)
}

export function normalizeBump(value: string): BumpType {
  if (value === 'patch' || value === 'minor' || value === 'major') {
    return value
  }
  throw new UsageError(`--bump 只支持 patch / minor / major，收到: ${value}`)
}

export function bumpVersion(version: string, type: BumpType): string {
  const match = SEMVER.exec(version)
  if (!match) {
    throw new ConfigError('版本号不是 semver，无法 bump', [
      { path: 'version', code: 'VERSION_INVALID', message: version },
    ])
  }
  let major = Number(match[1])
  let minor = Number(match[2])
  let patch = Number(match[3])

  if (type === 'major') {
    major += 1
    minor = 0
    patch = 0
  } else if (type === 'minor') {
    minor += 1
    patch = 0
  } else {
    patch += 1
  }
  return `${major}.${minor}.${patch}`
}

/** Node 包：kind 属于 JS/TS 生态且工程根存在 package.json。 */
export function isNodePackage(project: Project): boolean {
  return NODE_KINDS.has(project.kind) && fs.existsSync(path.join(project.absRoot, 'package.json'))
}

export function readPackageVersion(project: Project): string | null {
  if (!isNodePackage(project)) {
    return null
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(project.absRoot, 'package.json'), 'utf8')) as {
      version?: unknown
    }
    return typeof pkg.version === 'string' && isSemver(pkg.version) ? pkg.version : null
  } catch {
    return null
  }
}

interface VersionsFile {
  exists: boolean
  path: string
  data: { schemaVersion: number; projects: Record<string, string> }
  style: 'short' | 'qualified'
}

export interface BumpPlan {
  /** 全限定工程 id。 */
  projectId: string
  /** 当前版本。 */
  from: string
  /** bump 后的版本。 */
  to: string
  /** 是否同步工程根的 package.json；默认 false。 */
  packageJson: boolean
  /** 是否写入/更新 versions.json；默认 false。 */
  versionsJson: boolean
}

export function planVersionBumps(
  workspace: Workspace,
  projects: Project[],
  type: BumpType,
): BumpPlan[] {
  const file = readVersionsFile(workspace)
  const plans: BumpPlan[] = []

  for (const project of projects) {
    if (project.release.version) {
      throw new ConfigError('release.version 已固定，无法使用 --bump', [
        {
          path: `projects.${project.qualifiedId}.release.version`,
          code: 'VERSION_PINNED',
          message: '请移除 release.version，或手工修改版本',
        },
      ])
    }

    const from =
      workspace.versions[project.qualifiedId] ??
      readPackageVersion(project)
    if (!from) {
      throw new ConfigError('无法 bump：版本缺失', [
        {
          path: `projects.${project.qualifiedId}`,
          code: 'VERSION_MISSING',
          message: '请先声明 versions.json 或工程根 package.json 的 version',
        },
      ])
    }

    const packageJson = isNodePackage(project)
    plans.push({
      projectId: project.qualifiedId,
      from,
      to: bumpVersion(from, type),
      packageJson,
      versionsJson: file.exists,
    })
  }

  return plans
}

export function applyVersionBumps(workspace: Workspace, plans: BumpPlan[]): void {
  if (plans.length === 0) {
    return
  }

  const file = readVersionsFile(workspace)
  const shouldWriteVersions = plans.some(plan => plan.versionsJson)

  if (shouldWriteVersions) {
    const data = file.data
    const style = file.style

    for (const plan of plans) {
      if (!plan.versionsJson) {
        continue
      }
      const project = workspace.byId.get(plan.projectId)
      if (!project) {
        continue
      }
      data.projects[style === 'qualified' ? project.qualifiedId : project.id] = plan.to
    }

    atomicWriteJson(file.path, { schemaVersion: data.schemaVersion ?? 1, projects: data.projects })
  }

  for (const plan of plans) {
    if (plan.packageJson) {
      const project = workspace.byId.get(plan.projectId)
      if (!project) {
        continue
      }
      const packagePath = path.join(project.absRoot, 'package.json')
      const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8')) as Record<string, unknown>
      pkg.version = plan.to
      atomicWriteJson(packagePath, pkg)
    }
    workspace.versions[plan.projectId] = plan.to
  }
}

function readVersionsFile(workspace: Workspace): VersionsFile {
  const file = path.join(workspace.root, 'versions.json')
  if (!fs.existsSync(file)) {
    return {
      exists: false,
      path: file,
      data: { schemaVersion: 1, projects: {} },
      style: workspace.repos.length === 1 ? 'short' : 'qualified',
    }
  }

  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new ConfigError('versions.json 解析失败', [
      { path: 'versions.json', code: 'VERSIONS_JSON', message: (error as Error).message },
    ])
  }
  const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const projects =
    record.projects && typeof record.projects === 'object' && !Array.isArray(record.projects)
      ? (record.projects as Record<string, string>)
      : {}
  const keys = Object.keys(projects)
  const style =
    keys.length === 0
      ? workspace.repos.length === 1
        ? 'short'
        : 'qualified'
      : keys.some(key => key.includes('/'))
        ? 'qualified'
        : 'short'

  return {
    exists: true,
    path: file,
    data: {
      schemaVersion: typeof record.schemaVersion === 'number' ? record.schemaVersion : 1,
      projects,
    },
    style,
  }
}
