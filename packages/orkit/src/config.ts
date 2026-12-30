import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  ADAPTER_VERSION,
  KIND_ALIASES,
  REGISTERED_KINDS,
  defaultInputs,
  defaultLockfiles,
  defaultOutputs,
} from './adapters.ts'
import { usesVersionPlaceholder, validateArtifactTargetTemplate } from './artifact-template.ts'
import { ConfigError, type ErrorDetail } from './errors.ts'
import { sha256String, stableStringify } from './hash.ts'
import { isValidModeName } from './mode.ts'
import { readPackageVersion } from './version.ts'
import type {
  OrkitConfig,
  EnvConfig,
  Kind,
  NormalizedRelease,
  NginxConfig,
  NginxWebSocketRoute,
  OutputDecl,
  Project,
  ProjectConfig,
  ReleaseArtifactRule,
  ReleaseConfig,
  ReleaseDefaults,
  ReleaseHook,
  ReleaseHooks,
  Repo,
  RepoConfig,
  RuntimeConfig,
  TaskName,
  TaskOverride,
  Workspace,
} from './types.ts'

const CONFIG_FILES = ['orkit.config.ts', 'orkit.config.mjs', 'orkit.config.js', 'orkit.config.json']
const PROJECT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/
const TASK_NAMES: TaskName[] = [
  'install',
  'build',
  'test',
  'lint',
  'package',
  'archive',
  'start',
  'stop',
  'healthcheck',
  'dev',
]

const TOP_KEYS = ['schemaVersion', 'repos', 'projects', 'profiles', 'release', 'nginx', 'deploy', 'defaults']
const REPO_KEYS = ['path', 'url', 'ref', 'managed']
const PROJECT_KEYS = [
  'repo',
  'root',
  'kind',
  'dependsOn',
  'runtimeDependsOn',
  'tags',
  'inputs',
  'lockfiles',
  'outputs',
  'tasks',
  'toolchain',
  'env',
  'runtime',
  'release',
  'deploy',
  'policy',
  // legacy
  'dir',
  'type',
  'version',
  'build',
]
const RELEASE_KEYS = ['enabled', 'version', 'layout', 'artifacts', 'module']
const RUNTIME_KEYS = [
  'port',
  'health',
  'healthPolicy',
  'basePath',
  'cyclePolicy',
  'role',
  'entryPrefix',
  'entryPath',
  'entryProject',
  'webDir',
]

interface Draft {
  key: string
  keyUnqualified: boolean
  project: Project
  rawDependsOn: unknown
  rawRuntimeDependsOn: unknown
}

export async function loadWorkspace(startDir: string): Promise<Workspace> {
  const configPath = findConfig(startDir)
  const root = path.dirname(configPath)
  const configText = fs.readFileSync(configPath, 'utf8')
  const raw = await readConfig(configPath)

  const errors: ErrorDetail[] = []
  const warnings: string[] = []

  if (!isRecord(raw)) {
    throw new ConfigError(`配置文件必须导出一个对象: ${configPath}`)
  }

  checkKeys(raw, TOP_KEYS, 'config', '根级', errors)

  if (raw.schemaVersion !== undefined && raw.schemaVersion !== 1) {
    errors.push(detail('schemaVersion', 'SCHEMA_VERSION', `schemaVersion 只支持 1，收到: ${String(raw.schemaVersion)}`))
  }

  const repos = parseRepos(raw, root, errors)
  const repoById = new Map(repos.map(repo => [repo.id, repo]))
  const drafts = parseProjects(raw, repoById, warnings, errors)

  if (drafts.length === 0) {
    throw new ConfigError('配置校验失败', [
      detail('projects', 'PROJECTS_EMPTY', 'projects 不能为空'),
    ])
  }

  assertUniqueShortIds(drafts, errors)
  resolveDependencies(drafts, errors)
  validateMicroRuntime(drafts, errors)
  const releaseDefaults = parseReleaseDefaults(raw, errors, root)
  const nginx = parseNginx(raw, errors)
  validateSnapshotConfig(drafts, releaseDefaults, errors)
  validateOutputOverlap(drafts, releaseDefaults, errors)

  const projects = drafts.map(draft => draft.project)
  const byId = new Map(projects.map(project => [project.qualifiedId, project]))
  const versions = loadVersions(root, projects, errors)

  if (errors.length > 0) {
    throw new ConfigError(`配置校验失败（${errors.length} 项）`, errors)
  }

  const configHash = sha256String(configText)
  const defaults = isRecord(raw.defaults) ? raw.defaults : {}
  const manifestHash = sha256String(
    stableStringify({
      configHash,
      versions,
      adapters: ADAPTER_VERSION,
      toolchain: isRecord(defaults.toolchain) ? defaults.toolchain : {},
    }),
  )

  return {
    root,
    configPath,
    configText,
    configHash,
    manifestHash,
    repos,
    projects,
    byId,
    versions,
    releaseDefaults,
    nginx,
    warnings,
  }
}

export function resolveVersion(workspace: Workspace, project: Project): string | null {
  return (
    project.release.version ??
    workspace.versions[project.qualifiedId] ??
    readPackageVersion(project)
  )
}

export function selectProjects(workspace: Workspace, ids: string[]): Project[] {
  if (ids.length === 0) {
    return workspace.projects
  }
  const selected: Project[] = []
  for (const id of ids) {
    const project = workspace.byId.get(id) ?? findUniqueShort(workspace, id)
    if (!project) {
      throw new ConfigError('工程选择失败', [
        detail('--project', 'PROJECT_NOT_FOUND', `未找到工程: ${id}`),
      ])
    }
    if (!selected.includes(project)) {
      selected.push(project)
    }
  }
  return selected
}

export function findUniqueShort(workspace: Workspace, shortId: string): Project | null {
  const matches = workspace.projects.filter(project => project.id === shortId)
  if (matches.length === 1) {
    return matches[0]
  }
  if (matches.length > 1) {
    throw new ConfigError('短名歧义', [
      detail(
        '--project',
        'PROJECT_AMBIGUOUS',
        `短名 ${shortId} 命中多个工程: ${matches.map(match => match.qualifiedId).join(', ')}`,
      ),
    ])
  }
  return null
}

/**
 * 解析微应用的入口工程（role=master）。
 *
 * 解析顺序：显式 `runtime.entryProject`（全限定 / 同仓短名 / 全局唯一短名）
 * → 工作区内唯一的 `role=master` 工程。无法确定时返回 null（加载期校验已拦截）。
 */
export function resolveEntryProject(workspace: Workspace, project: Project): Project | null {
  const runtime = project.runtime
  if (!runtime || runtime.role !== 'micro') {
    return null
  }
  if (runtime.entryProject) {
    const direct = workspace.byId.get(runtime.entryProject)
    if (direct) {
      return direct
    }
    const sameRepo = workspace.byId.get(`${project.repoId}/${runtime.entryProject}`)
    if (sameRepo) {
      return sameRepo
    }
    const matches = workspace.projects.filter(candidate => candidate.id === runtime.entryProject)
    return matches.length === 1 ? matches[0] : null
  }
  const masters = workspace.projects.filter(candidate => candidate.runtime?.role === 'master')
  return masters.length === 1 ? masters[0] : null
}

/**
 * 展开请求集合：选中的微应用自动带上其入口工程（role=master），
 * 使 `dev` / `start` 的地址表 ENTRY 可计算、基座一定被拉起。
 */
export function expandWithEntryProjects(workspace: Workspace, requested: Project[]): Project[] {
  const result = new Map(requested.map(project => [project.qualifiedId, project]))
  for (const project of requested) {
    if (project.runtime?.role !== 'micro') {
      continue
    }
    const entry = resolveEntryProject(workspace, project)
    if (entry) {
      result.set(entry.qualifiedId, entry)
    }
  }
  return [...result.values()]
}

// ---------------------------------------------------------------------------
// 文件加载
// ---------------------------------------------------------------------------

function findConfig(startDir: string): string {
  let dir = path.resolve(startDir)
  while (true) {
    const found = CONFIG_FILES.map(name => path.join(dir, name)).filter(candidate => fs.existsSync(candidate))
    if (found.length > 1) {
      throw new ConfigError('同一目录存在多份配置文件', [
        detail('config', 'CONFIG_MULTIPLE', `请只保留一份: ${found.join(', ')}`),
      ])
    }
    if (found.length === 1) {
      return found[0]
    }
    const parent = path.dirname(dir)
    if (parent === dir) {
      break
    }
    dir = parent
  }
  throw new ConfigError(`未找到配置文件（${CONFIG_FILES.join(' / ')}），请运行 orkit init`)
}

async function readConfig(configPath: string): Promise<unknown> {
  if (configPath.endsWith('.json')) {
    try {
      return JSON.parse(fs.readFileSync(configPath, 'utf8'))
    } catch (error) {
      throw new ConfigError(`JSON 解析失败: ${configPath}`, [
        detail('config', 'CONFIG_JSON', (error as Error).message),
      ])
    }
  }
  const module = await import(pathToFileURL(configPath).href)
  return 'default' in module ? module.default : module
}

// ---------------------------------------------------------------------------
// repos
// ---------------------------------------------------------------------------

function parseRepos(raw: Record<string, unknown>, root: string, errors: ErrorDetail[]): Repo[] {
  const source = raw.repos ?? { self: { path: '.' } }
  if (!isRecord(source)) {
    errors.push(detail('repos', 'REPOS_INVALID', 'repos 必须是对象'))
    return []
  }

  const repos: Repo[] = []
  const seenPaths = new Map<string, string>()

  for (const [id, value] of Object.entries(source)) {
    const where = `repos.${id}`
    if (!PROJECT_ID.test(id)) {
      errors.push(detail(where, 'REPO_ID', 'repo id 必须使用 kebab-case'))
      continue
    }
    if (!isRecord(value)) {
      errors.push(detail(where, 'REPO_INVALID', 'repo 配置必须是对象'))
      continue
    }
    checkKeys(value, REPO_KEYS, where, where, errors)
    if (typeof value.path !== 'string' || !value.path.trim()) {
      errors.push(detail(`${where}.path`, 'REPO_PATH', 'path 必填'))
      continue
    }

    const absPath = path.resolve(root, value.path)
    const managed = value.managed === true
    if (!managed) {
      const stat = fs.statSync(absPath, { throwIfNoEntry: false })
      if (!stat || !stat.isDirectory()) {
        errors.push(detail(`${where}.path`, 'REPO_MISSING', `仓库目录不存在: ${value.path}`))
        continue
      }
    }

    const previous = seenPaths.get(absPath)
    if (previous) {
      errors.push(detail(`${where}.path`, 'REPO_DUPLICATE', `与仓库 ${previous} 指向同一目录`))
    }
    seenPaths.set(absPath, id)

    repos.push({
      id,
      path: value.path,
      absPath,
      url: typeof value.url === 'string' ? value.url : undefined,
      ref: typeof value.ref === 'string' ? value.ref : undefined,
      managed,
    })
  }

  if (repos.length === 0) {
    errors.push(detail('repos', 'REPOS_EMPTY', '至少需要一个仓库'))
  }
  return repos
}

// ---------------------------------------------------------------------------
// projects
// ---------------------------------------------------------------------------

function parseProjects(
  raw: Record<string, unknown>,
  repoById: Map<string, Repo>,
  warnings: string[],
  errors: ErrorDetail[],
): Draft[] {
  if (!isRecord(raw.projects)) {
    errors.push(detail('projects', 'PROJECTS_INVALID', 'projects 必须是对象'))
    return []
  }

  const drafts: Draft[] = []
  const defaultRepoId = repoById.size === 1 ? [...repoById.keys()][0] : null

  for (const [key, value] of Object.entries(raw.projects)) {
    const where = `projects.${key}`
    if (!isRecord(value)) {
      errors.push(detail(where, 'PROJECT_INVALID', '工程配置必须是对象'))
      continue
    }

    checkKeys(value, PROJECT_KEYS, where, where, errors)
    const project = value as ProjectConfig

    const qualified = key.includes('/')
    const [keyRepoId, shortId] = qualified ? key.split('/', 2) : [undefined, key]
    if (!shortId || !PROJECT_ID.test(shortId)) {
      errors.push(detail(where, 'PROJECT_ID', `工程 id 必须使用 kebab-case: ${shortId ?? key}`))
      continue
    }
    if (keyRepoId && !repoById.has(keyRepoId)) {
      errors.push(detail(where, 'PROJECT_REPO', `键中的仓库未声明: ${keyRepoId}`))
      continue
    }

    const repoId = keyRepoId ?? project.repo ?? defaultRepoId
    if (!repoId) {
      errors.push(detail(where, 'PROJECT_REPO', '多仓工作区必须显式声明 repo'))
      continue
    }
    if (!repoById.has(repoId)) {
      errors.push(detail(`${where}.repo`, 'PROJECT_REPO', `仓库未声明: ${repoId}`))
      continue
    }
    if (project.repo && keyRepoId && project.repo !== keyRepoId) {
      errors.push(detail(`${where}.repo`, 'PROJECT_REPO', `与键中的仓库 ${keyRepoId} 不一致`))
      continue
    }

    const repo = repoById.get(repoId)
    if (!repo) {
      continue
    }

    const legacyFields = ['dir', 'type', 'version', 'build'].filter(field => project[field as keyof ProjectConfig] !== undefined)
    if (typeof project.release === 'boolean') {
      legacyFields.push('release')
    }
    if (legacyFields.length > 0) {
      warnings.push(`工程 ${key} 使用了旧字段 ${legacyFields.join('/')}，已按 v1 迁移；新配置请使用 root/kind/tasks/release.enabled`)
    }

    if (project.root && project.dir) {
      errors.push(detail(where, 'PROJECT_ROOT', 'root 与旧字段 dir 不能同时出现'))
      continue
    }
    const rootValue = project.root ?? project.dir
    if (typeof rootValue !== 'string' || !rootValue.trim()) {
      errors.push(detail(`${where}.root`, 'PROJECT_ROOT', 'root 必填'))
      continue
    }

    const rawKind = project.kind ?? (project.type ? KIND_ALIASES[project.type] ?? project.type : undefined)
    if (!rawKind) {
      errors.push(detail(`${where}.kind`, 'PROJECT_KIND', 'kind 必填'))
      continue
    }
    if (!REGISTERED_KINDS.includes(rawKind as Kind)) {
      errors.push(
        detail(
          `${where}.kind`,
          'PROJECT_KIND',
          `未知 kind: ${rawKind}；已注册: ${REGISTERED_KINDS.join(', ')}`,
        ),
      )
      continue
    }
    const kind = rawKind as Kind

    const absRoot = path.resolve(repo.absPath, rootValue)
    const relative = path.relative(repo.absPath, absRoot)
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      errors.push(detail(`${where}.root`, 'PROJECT_ROOT', 'root 不能超出所属仓库'))
      continue
    }
    const stat = fs.statSync(absRoot, { throwIfNoEntry: false })
    if (!stat || !stat.isDirectory()) {
      errors.push(detail(`${where}.root`, 'PROJECT_ROOT', `工程目录不存在: ${rootValue}`))
      continue
    }

    const outputs = normalizeOutputs(project, kind, where, errors)
    const inputs = project.inputs ?? defaultInputs(kind)
    if (!inputs) {
      errors.push(detail(`${where}.inputs`, 'PROJECT_INPUTS', 'script 工程必须显式声明 inputs'))
    }
    const lockfiles = project.lockfiles ?? defaultLockfiles(kind) ?? []
    const tasks = normalizeTasks(project, where, errors)

    const runtime = normalizeRuntime(project.runtime, where, errors)
    const release = normalizeRelease(project, where, errors)
    if (release.version && !SEMVER.test(release.version)) {
      errors.push(detail(`${where}.release.version`, 'PROJECT_VERSION', `版本号不是 semver: ${release.version}`))
    }

    const env = normalizeEnv(project.env, where, errors)

    const qualifiedId = `${repo.id}/${shortId}`
    drafts.push({
      key,
      keyUnqualified: !qualified,
      rawDependsOn: project.dependsOn,
      rawRuntimeDependsOn: project.runtimeDependsOn,
      project: {
        id: shortId,
        repoId: repo.id,
        qualifiedId,
        repoPath: repo.absPath,
        root: rootValue,
        absRoot,
        kind,
        tags: Array.isArray(project.tags) ? project.tags.filter((tag): tag is string => typeof tag === 'string') : [],
        dependsOn: [],
        runtimeDependsOn: [],
        inputs: inputs ?? [],
        lockfiles,
        outputs: outputs ?? [],
        tasks,
        env,
        runtime,
        release,
        legacyVersion: project.version,
      },
    })
  }

  return drafts
}

function normalizeOutputs(
  project: ProjectConfig,
  kind: Kind,
  where: string,
  errors: ErrorDetail[],
): OutputDecl[] | null {
  const source = project.outputs ?? defaultOutputs(kind)
  if (!source || (Array.isArray(source) && source.length === 0)) {
    errors.push(detail(`${where}.outputs`, 'PROJECT_OUTPUTS', '至少需要一个 outputs 条目'))
    return null
  }
  if (!Array.isArray(source)) {
    errors.push(detail(`${where}.outputs`, 'PROJECT_OUTPUTS', 'outputs 必须是数组'))
    return null
  }

  const outputs: OutputDecl[] = []
  const ids = new Set<string>()
  source.forEach((entry, index) => {
    const item = typeof entry === 'string' ? { path: entry } : entry
    if (!isRecord(item) || typeof item.path !== 'string' || !item.path.trim()) {
      errors.push(detail(`${where}.outputs[${index}]`, 'PROJECT_OUTPUTS', 'outputs 条目缺少 path'))
      return
    }
    if (path.isAbsolute(item.path)) {
      errors.push(detail(`${where}.outputs[${index}].path`, 'PROJECT_OUTPUTS', 'outputs 必须是相对路径'))
      return
    }
    const id = typeof item.id === 'string' && item.id ? item.id : path.basename(item.path.replaceAll('{mode}', 'dev'))
    if (ids.has(id)) {
      errors.push(detail(`${where}.outputs[${index}].id`, 'PROJECT_OUTPUT_ID', `output id 重复: ${id}`))
      return
    }
    ids.add(id)
    if (item.exclude !== undefined && !Array.isArray(item.exclude)) {
      errors.push(detail(`${where}.outputs[${index}].exclude`, 'PROJECT_OUTPUTS', 'exclude 必须是数组'))
      return
    }
    outputs.push({
      id,
      path: item.path.trim(),
      type: item.type === 'file' || item.type === 'glob' ? item.type : 'dir',
      exclude: Array.isArray(item.exclude) ? item.exclude.filter((value): value is string => typeof value === 'string') : undefined,
    })
  })
  return outputs
}

function normalizeTasks(project: ProjectConfig, where: string, errors: ErrorDetail[]): Partial<Record<TaskName, TaskOverride>> {
  const tasks: Partial<Record<TaskName, TaskOverride>> = {}
  if (project.tasks !== undefined) {
    if (!isRecord(project.tasks)) {
      errors.push(detail(`${where}.tasks`, 'PROJECT_TASKS', 'tasks 必须是对象'))
    } else {
      for (const [name, value] of Object.entries(project.tasks)) {
        if (!TASK_NAMES.includes(name as TaskName)) {
          errors.push(detail(`${where}.tasks.${name}`, 'PROJECT_TASKS', `未知任务名: ${name}`))
          continue
        }
        validateTaskOverride(name, value, where, errors)
        tasks[name as TaskName] = value as TaskOverride
      }
    }
  }
  if (project.build !== undefined) {
    if (tasks.build !== undefined) {
      errors.push(detail(`${where}.build`, 'PROJECT_TASKS', 'build 与 tasks.build 不能同时出现'))
    } else {
      tasks.build = project.build
    }
  }
  return tasks
}

/**
 * 任务覆盖校验：
 * - 字符串：通用命令；
 * - 对象（不含 command）：按模式取值的命令表（值必须是字符串）；
 * - 对象（含 command）：TaskOverrideObject——command 必填（字符串或按模式对象）；可选 cwd（非空字符串，相对工程根）、
 *   env（EnvMap：string | number | boolean | null）、timeoutMs（正数毫秒，0 也可视为不超时？要求 > 0）。
 */
function validateTaskOverride(task: string, value: unknown, where: string, errors: ErrorDetail[]): void {
  const base = `${where}.tasks.${task}`
  if (typeof value === 'string') {
    return
  }
  if (!isRecord(value)) {
    errors.push(detail(base, 'PROJECT_TASKS', '任务必须是命令字符串或对象'))
    return
  }
  if ('command' in value) {
    const command = value.command
    if (typeof command === 'string') {
      if (!command.trim()) {
        errors.push(detail(`${base}.command`, 'PROJECT_TASKS', 'command 不能为空字符串'))
      }
    } else if (isRecord(command)) {
      const entries = Object.entries(command)
      if (entries.length === 0) {
        errors.push(detail(`${base}.command`, 'PROJECT_TASKS', 'command 模式对象不能为空'))
      }
      for (const [mode, spec] of entries) {
        if (typeof spec !== 'string' || !spec.trim()) {
          errors.push(detail(`${base}.command.${mode}`, 'PROJECT_TASKS', '按模式的 command 值必须是字符串'))
        }
      }
    } else {
      errors.push(detail(`${base}.command`, 'PROJECT_TASKS', 'command 必须是字符串或按模式取值的对象'))
    }
    if (value.cwd !== undefined && (typeof value.cwd !== 'string' || !value.cwd.trim())) {
      errors.push(detail(`${base}.cwd`, 'PROJECT_TASKS', 'cwd 必须是非空字符串（相对工程根的目录，或绝对路径）'))
    }
    if (value.timeoutMs !== undefined) {
      if (typeof value.timeoutMs !== 'number' || !Number.isFinite(value.timeoutMs) || value.timeoutMs <= 0) {
        errors.push(detail(`${base}.timeoutMs`, 'PROJECT_TASKS', 'timeoutMs 必须是正数（毫秒）'))
      }
    }
    if (value.env !== undefined) {
      if (!isRecord(value.env)) {
        errors.push(detail(`${base}.env`, 'PROJECT_TASKS', 'env 必须是对象（值：string | number | boolean | null）'))
      } else {
        for (const [key, entry] of Object.entries(value.env)) {
          if (entry !== null && typeof entry !== 'string' && typeof entry !== 'number' && typeof entry !== 'boolean') {
            errors.push(detail(`${base}.env.${key}`, 'PROJECT_TASKS', '任务 env 值必须是 string | number | boolean | null'))
          }
        }
      }
    }
    return
  }
  // 纯模式命令表（CommandSpec 对象）
  for (const [mode, spec] of Object.entries(value)) {
    if (typeof spec !== 'string' || !spec.trim()) {
      errors.push(detail(`${base}.${mode}`, 'PROJECT_TASKS', '按模式的命令值必须是字符串（若需 cwd/env/timeoutMs 请使用 { command, ... } 形式）'))
    }
  }
}

function normalizeRuntime(value: unknown, where: string, errors: ErrorDetail[]): RuntimeConfig | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!isRecord(value)) {
    errors.push(detail(`${where}.runtime`, 'PROJECT_RUNTIME', 'runtime 必须是对象'))
    return undefined
  }
  checkKeys(value, RUNTIME_KEYS, `${where}.runtime`, `${where}.runtime`, errors)

  const runtime: RuntimeConfig = {}
  if (value.port !== undefined) {
    if (!isRecord(value.port)) {
      errors.push(detail(`${where}.runtime.port`, 'PROJECT_PORT', 'port 必须是对象'))
    } else {
      const portValue = value.port
      const forms = ['fixed', 'preferred', 'range'].filter(
        key => portValue[key] !== undefined,
      )
      if (forms.length > 1) {
        errors.push(
          detail(
            `${where}.runtime.port`,
            'PROJECT_PORT',
            `port 只能声明以下之一，收到: ${forms.join(' / ')}`,
          ),
        )
      } else if (forms.length === 0) {
        errors.push(
          detail(`${where}.runtime.port`, 'PROJECT_PORT', 'port 需要 fixed / preferred / range 之一'),
        )
      } else if (typeof portValue.fixed === 'number') {
        if (!isPort(portValue.fixed)) {
          errors.push(detail(`${where}.runtime.port.fixed`, 'PROJECT_PORT', 'fixed 必须是 1-65535'))
        } else {
          runtime.port = { fixed: portValue.fixed }
        }
      } else if (typeof portValue.preferred === 'number') {
        if (!isPort(portValue.preferred)) {
          errors.push(detail(`${where}.runtime.port.preferred`, 'PROJECT_PORT', 'preferred 必须是 1-65535'))
        } else {
          runtime.port = { preferred: portValue.preferred }
        }
      } else if (Array.isArray(portValue.range) && portValue.range.length === 2) {
        const [start, end] = portValue.range
        if (typeof start !== 'number' || typeof end !== 'number' || !isPort(start) || !isPort(end) || start > end) {
          errors.push(detail(`${where}.runtime.port.range`, 'PROJECT_PORT', 'range 必须是 [start, end] 且 start <= end'))
        } else {
          runtime.port = { range: [start, end] }
        }
      } else {
        errors.push(
          detail(`${where}.runtime.port`, 'PROJECT_PORT', 'port 需要 fixed / preferred / range 之一'),
        )
      }
    }
  }

  if (value.health !== undefined) {
    if (!isRecord(value.health)) {
      errors.push(detail(`${where}.runtime.health`, 'PROJECT_HEALTH', 'health 必须是对象'))
    } else if (typeof value.health.http === 'string') {
      runtime.health = {
        http: value.health.http,
        expectStatus: typeof value.health.expectStatus === 'number' ? value.health.expectStatus : undefined,
      }
    } else if (typeof value.health.tcp === 'number' && isPort(value.health.tcp)) {
      runtime.health = { tcp: value.health.tcp }
    } else if (typeof value.health.exec === 'string') {
      runtime.health = { exec: value.health.exec }
    } else {
      errors.push(detail(`${where}.runtime.health`, 'PROJECT_HEALTH', 'health 需要 http / tcp / exec 之一'))
    }
  }

  if (value.healthPolicy !== undefined) {
    if (!isRecord(value.healthPolicy)) {
      errors.push(detail(`${where}.runtime.healthPolicy`, 'PROJECT_HEALTH', 'healthPolicy 必须是对象'))
    } else {
      runtime.healthPolicy = {
        intervalMs: typeof value.healthPolicy.intervalMs === 'number' ? value.healthPolicy.intervalMs : undefined,
        timeoutMs: typeof value.healthPolicy.timeoutMs === 'number' ? value.healthPolicy.timeoutMs : undefined,
        retries: typeof value.healthPolicy.retries === 'number' ? value.healthPolicy.retries : undefined,
      }
    }
  }

  if (typeof value.basePath === 'string') {
    runtime.basePath = value.basePath
  }
  if (value.cyclePolicy === 'allow' || value.cyclePolicy === 'break') {
    runtime.cyclePolicy = value.cyclePolicy
  }

  if (value.role !== undefined) {
    if (value.role !== 'master' && value.role !== 'micro') {
      errors.push(detail(`${where}.runtime.role`, 'PROJECT_ROLE', 'role 仅支持 master | micro'))
    } else {
      runtime.role = value.role
      if (value.role === 'micro') {
        if (typeof value.entryPrefix !== 'string' || !value.entryPrefix) {
          errors.push(detail(`${where}.runtime.entryPrefix`, 'PROJECT_ENTRY', 'role=micro 时 entryPrefix 必填'))
        }
        if (typeof value.entryPath !== 'string' || !value.entryPath) {
          errors.push(detail(`${where}.runtime.entryPath`, 'PROJECT_ENTRY', 'role=micro 时 entryPath 必填'))
        }
      }
    }
  }
  if (typeof value.entryPrefix === 'string') {
    if (!/^\/.+/.test(value.entryPrefix) || value.entryPrefix.endsWith('/')) {
      errors.push(
        detail(`${where}.runtime.entryPrefix`, 'PROJECT_ENTRY', 'entryPrefix 须以 / 开头、不以 / 结尾'),
      )
    } else {
      runtime.entryPrefix = value.entryPrefix
    }
  }
  if (typeof value.entryPath === 'string') {
    if (!value.entryPath.startsWith('/')) {
      errors.push(detail(`${where}.runtime.entryPath`, 'PROJECT_ENTRY', 'entryPath 须以 / 开头'))
    } else {
      runtime.entryPath = value.entryPath
    }
  }
  if (typeof value.entryProject === 'string' && value.entryProject.trim()) {
    runtime.entryProject = value.entryProject.trim()
  }
  if (typeof value.webDir === 'string') {
    if (!value.webDir.trim() || path.isAbsolute(value.webDir) || value.webDir.split(/[\\/]/).includes('..')) {
      errors.push(detail(`${where}.runtime.webDir`, 'PROJECT_WEB_DIR', 'webDir 须为相对路径且不含 ..'))
    } else {
      runtime.webDir = value.webDir.trim()
    }
  }

  return runtime
}

function normalizeRelease(project: ProjectConfig, where: string, errors: ErrorDetail[]): NormalizedRelease {
  const value = project.release
  const result: NormalizedRelease = { enabled: true }

  if (typeof value === 'boolean') {
    result.enabled = value
  } else if (value !== undefined) {
    if (!isRecord(value)) {
      errors.push(detail(`${where}.release`, 'PROJECT_RELEASE', 'release 必须是对象或布尔值'))
    } else {
      checkKeys(value, RELEASE_KEYS, `${where}.release`, `${where}.release`, errors)
      const release = value as ReleaseConfig
      if (typeof release.enabled === 'boolean') {
        result.enabled = release.enabled
      }
      if (typeof release.version === 'string') {
        result.version = release.version
      }
      if (release.layout === 'flat' || release.layout === 'versioned') {
        result.layout = release.layout
      }
      if (typeof release.module === 'string' && release.module.trim()) {
        result.module = release.module.trim()
      } else if (release.module !== undefined) {
        errors.push(detail(`${where}.release.module`, 'PROJECT_RELEASE', 'module 必须是非空字符串（根 releases 的键）'))
      }
      if (release.artifacts !== undefined) {
        if (!Array.isArray(release.artifacts)) {
          errors.push(detail(`${where}.release.artifacts`, 'PROJECT_RELEASE', 'artifacts 必须是数组'))
        } else {
          const artifacts: ReleaseArtifactRule[] = []
          release.artifacts.forEach((rule, index) => {
            if (!isArtifactRule(rule)) {
              errors.push(
                detail(
                  `${where}.release.artifacts[${index}]`,
                  'PROJECT_RELEASE',
                  'artifacts 条目需要 from（字符串或 { prod, dev? } 对象）',
                ),
              )
              return
            }
            if (typeof rule.to !== 'string' || !rule.to.trim()) {
              errors.push(detail(`${where}.release.artifacts[${index}].to`, 'PROJECT_RELEASE', 'artifacts 条目需要 to（归档目标，相对 outDir）'))
              return
            }
            const templateErrors = validateArtifactTargetTemplate(rule.to.trim())
            if (templateErrors.length > 0) {
              for (const message of templateErrors) {
                errors.push(detail(`${where}.release.artifacts[${index}].to`, 'ARTIFACT_TEMPLATE', message))
              }
              return
            }
            if (rule.exclude !== undefined && (!Array.isArray(rule.exclude) || rule.exclude.some(item => typeof item !== 'string'))) {
              errors.push(detail(`${where}.release.artifacts[${index}].exclude`, 'PROJECT_RELEASE', 'exclude 必须是字符串数组'))
              return
            }
            artifacts.push({
              from: rule.from,
              to: rule.to.trim(),
              exclude: rule.exclude ? rule.exclude.filter((item): item is string => typeof item === 'string') : undefined,
            })
          })
          result.artifacts = artifacts
        }
      }
    }
  }

  if (project.version !== undefined) {
    if (result.version !== undefined) {
      errors.push(detail(`${where}.version`, 'PROJECT_VERSION', 'version 与 release.version 不能同时出现'))
    } else if (typeof project.version === 'string') {
      result.version = project.version
    }
  }

  return result
}

function isArtifactRule(value: unknown): value is ReleaseArtifactRule {
  if (!isRecord(value)) {
    return false
  }
  const from = value.from
  if (typeof from === 'string') {
    return from.trim().length > 0
  }
  if (!isRecord(from) || typeof from.prod !== 'string' || !from.prod.trim()) {
    return false
  }
  return Object.values(from).every(item => typeof item === 'string')
}

function normalizeEnv(value: unknown, where: string, errors: ErrorDetail[]): EnvConfig {
  if (value === undefined) {
    return {}
  }
  if (!isRecord(value)) {
    errors.push(detail(`${where}.env`, 'PROJECT_ENV', 'env 必须是对象'))
    return {}
  }
  const env: EnvConfig = {}
  if (Array.isArray(value.required)) {
    env.required = value.required.filter((item): item is string => typeof item === 'string')
  }
  if (isRecord(value.defaults)) {
    env.defaults = value.defaults as Record<string, string | number | boolean | null>
  }
  if (isRecord(value.secrets)) {
    for (const [key, secret] of Object.entries(value.secrets)) {
      if (typeof secret !== 'string' || !secret.startsWith('secret://')) {
        errors.push(detail(`${where}.env.secrets.${key}`, 'PROJECT_ENV', 'secret 必须是 secret://provider/key'))
      }
    }
    env.secrets = value.secrets as Record<string, string>
  }
  return env
}

// ---------------------------------------------------------------------------
// 跨工程校验
// ---------------------------------------------------------------------------

function assertUniqueShortIds(drafts: Draft[], errors: ErrorDetail[]): void {
  const counts = new Map<string, Draft[]>()
  for (const draft of drafts) {
    const list = counts.get(draft.project.id) ?? []
    list.push(draft)
    counts.set(draft.project.id, list)
  }
  for (const [shortId, list] of counts) {
    if (list.length > 1 && list.some(draft => draft.keyUnqualified)) {
      errors.push(
        detail(
          'projects',
          'PROJECT_AMBIGUOUS',
          `短名 ${shortId} 在多个仓库重复，相关工程必须使用 repoId/projectId 全限定键: ${list
            .map(draft => draft.project.qualifiedId)
            .join(', ')}`,
        ),
      )
    }
  }
}

function resolveDependencies(drafts: Draft[], errors: ErrorDetail[]): void {
  const byQualified = new Map(drafts.map(draft => [draft.project.qualifiedId, draft.project]))
  const byShort = new Map<string, Project[]>()
  for (const draft of drafts) {
    const list = byShort.get(draft.project.id) ?? []
    list.push(draft.project)
    byShort.set(draft.project.id, list)
  }

  const resolve = (ref: string, self: Project, field: string): string | null => {
    if (ref.includes('/')) {
      if (byQualified.has(ref)) {
        return ref
      }
      errors.push(detail(field, 'PROJECT_DEP_MISSING', `依赖不存在: ${ref}`))
      return null
    }
    const sameRepo = `${self.repoId}/${ref}`
    if (byQualified.has(sameRepo)) {
      return sameRepo
    }
    const candidates = byShort.get(ref) ?? []
    if (candidates.length === 1) {
      return candidates[0].qualifiedId
    }
    if (candidates.length > 1) {
      errors.push(detail(field, 'PROJECT_AMBIGUOUS', `依赖短名歧义: ${ref}，请使用全限定 id`))
      return null
    }
    errors.push(detail(field, 'PROJECT_DEP_MISSING', `依赖不存在: ${ref}`))
    return null
  }

  for (const draft of drafts) {
    const raw = draft.project
    const dependsOn = Array.isArray(draft.rawDependsOn) ? draft.rawDependsOn : []
    const runtimeDependsOn = Array.isArray(draft.rawRuntimeDependsOn) ? draft.rawRuntimeDependsOn : []
    raw.dependsOn = dependsOn
      .filter((ref): ref is string => typeof ref === 'string')
      .map(ref => resolve(ref, raw, `projects.${draft.key}.dependsOn`))
      .filter((value): value is string => value !== null)
    raw.runtimeDependsOn = runtimeDependsOn
      .filter((ref): ref is string => typeof ref === 'string')
      .map(ref => resolve(ref, raw, `projects.${draft.key}.runtimeDependsOn`))
      .filter((value): value is string => value !== null)
  }
}

/**
 * 微前端运行时字段的跨工程校验：
 * - `role=master` 最多一个；
 * - `entryPrefix` 全局唯一；
 * - `role=micro` 必须能解析到唯一的 `role=master` 工程（显式 entryProject 或唯一 master）。
 */
function validateMicroRuntime(drafts: Draft[], errors: ErrorDetail[]): void {
  const masters = drafts.filter(draft => draft.project.runtime?.role === 'master')
  if (masters.length > 1) {
    errors.push(
      detail(
        'projects',
        'MICRO_MASTER_MULTIPLE',
        `role=master 最多一个，当前: ${masters.map(draft => draft.project.qualifiedId).join(', ')}`,
      ),
    )
  }

  const byQualified = new Map(drafts.map(draft => [draft.project.qualifiedId, draft.project]))
  const shortCounts = new Map<string, number>()
  for (const draft of drafts) {
    shortCounts.set(draft.project.id, (shortCounts.get(draft.project.id) ?? 0) + 1)
  }

  const resolveProject = (ref: string, self: Project): Project | null => {
    if (ref.includes('/')) {
      return byQualified.get(ref) ?? null
    }
    const sameRepo = byQualified.get(`${self.repoId}/${ref}`)
    if (sameRepo) {
      return sameRepo
    }
    if ((shortCounts.get(ref) ?? 0) === 1) {
      return drafts.find(draft => draft.project.id === ref)?.project ?? null
    }
    return null
  }

  const prefixes = new Map<string, string>()

  for (const draft of drafts) {
    const project = draft.project
    const runtime = project.runtime
    if (!runtime) {
      continue
    }

    if (runtime.role === 'micro') {
      const target = runtime.entryProject
        ? resolveProject(runtime.entryProject, project)
        : masters.length === 1
          ? masters[0].project
          : null
      if (!target) {
        errors.push(
          detail(
            `projects.${draft.key}.runtime.entryProject`,
            'MICRO_ENTRY_PROJECT',
            '无法确定入口工程：请声明 entryProject，或保证工作区内恰有一个 role=master 的工程',
          ),
        )
      } else if (target.runtime?.role !== 'master') {
        errors.push(
          detail(
            `projects.${draft.key}.runtime.entryProject`,
            'MICRO_ENTRY_PROJECT',
            `entryProject 必须指向 role=master 的工程: ${target.qualifiedId}`,
          ),
        )
      }
      if (runtime.entryPrefix) {
        const previous = prefixes.get(runtime.entryPrefix)
        if (previous) {
          errors.push(
            detail(
              `projects.${draft.key}.runtime.entryPrefix`,
              'MICRO_ENTRY_PREFIX_DUPLICATE',
              `entryPrefix ${runtime.entryPrefix} 与 ${previous} 重复`,
            ),
          )
        } else {
          prefixes.set(runtime.entryPrefix, project.qualifiedId)
        }
      }
    }
  }
}

function validateOutputOverlap(
  drafts: Draft[],
  releaseDefaults: ReleaseDefaults,
  errors: ErrorDetail[],
): void {
  const modes = new Set(['dev', 'prod', ...Object.keys(releaseDefaults.modeDirs)])
  for (const mode of modes) {
    const claims: Array<{ path: string; projectId: string; raw: string }> = []
    for (const draft of drafts) {
      for (const output of draft.project.outputs) {
        const resolved = path.resolve(draft.project.absRoot, output.path.replaceAll('{mode}', mode))
        claims.push({
          path: stripGlobSuffix(resolved),
          projectId: draft.project.qualifiedId,
          raw: output.path,
        })
      }
    }
    claims.sort((a, b) => a.path.localeCompare(b.path))
    for (let index = 1; index < claims.length; index += 1) {
      const previous = claims[index - 1]
      const current = claims[index]
      if (previous.projectId === current.projectId && previous.raw === current.raw) {
        continue
      }
      if (current.path === previous.path || current.path.startsWith(`${previous.path}${path.sep}`)) {
        errors.push(
          detail(
            `projects.${current.projectId}.outputs`,
            'PROJECT_OUTPUT_OVERLAP',
            `输出路径与 ${previous.projectId} 的 ${previous.raw} 重叠: ${current.raw} (mode=${mode})`,
          ),
        )
      }
    }
  }
}

/**
 * snapshot 策略的配置校验（仅当工作区 release.strategy = snapshot）：
 * 每个参与发布的工程必须有 release.artifacts（from/to），且模块键（release.module ?? 工程 id）唯一。
 */
function validateSnapshotConfig(drafts: Draft[], releaseDefaults: ReleaseDefaults, errors: ErrorDetail[]): void {
  if (releaseDefaults.strategy !== 'snapshot') {
    return
  }
  const modules = new Map<string, string>()
  for (const draft of drafts) {
    const project = draft.project
    if (!project.release.enabled) {
      continue
    }
    const module = project.release.module ?? project.id
    const previous = modules.get(module)
    if (previous) {
      errors.push(
        detail(
          `projects.${draft.key}.release.module`,
          'SNAPSHOT_MODULE_DUPLICATE',
          `snapshot 模块键 ${module} 与 ${previous} 重复（用 release.module 指定根 releases 中的唯一键）`,
        ),
      )
    } else {
      modules.set(module, project.qualifiedId)
    }
    const artifacts = project.release.artifacts ?? []
    if (artifacts.length === 0) {
      errors.push(
        detail(
          `projects.${draft.key}.release.artifacts`,
          'SNAPSHOT_ARTIFACTS_MISSING',
          `snapshot 策略要求 ${project.qualifiedId} 声明 release.artifacts（至少一条 { from, to }）`,
        ),
      )
    }
    const layout = project.release.layout ?? releaseDefaults.layout
    if (layout === 'versioned') {
      artifacts.forEach((rule, index) => {
        if (rule.to && usesVersionPlaceholder(rule.to)) {
          errors.push(
            detail(
              `projects.${draft.key}.release.artifacts[${index}].to`,
              'ARTIFACT_TEMPLATE',
              'versioned 布局会自动在 to 下追加 <version>/ 目录，to 模板不要使用 {version}（要完全自定义版本目录可设 release.layout: flat）',
            ),
          )
        }
      })
    }
  }
}

function stripGlobSuffix(value: string): string {
  const segments = value.split(path.sep)
  const base: string[] = []
  for (const segment of segments) {
    if (/[*?[\]{}]/.test(segment)) {
      break
    }
    base.push(segment)
  }
  return base.join(path.sep)
}

// ---------------------------------------------------------------------------
// versions.json 与发布默认值
// ---------------------------------------------------------------------------

function loadVersions(root: string, projects: Project[], errors: ErrorDetail[]): Record<string, string> {
  const file = path.join(root, 'versions.json')
  if (!fs.existsSync(file)) {
    return {}
  }
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    errors.push(detail('versions.json', 'VERSIONS_JSON', (error as Error).message))
    return {}
  }
  if (!isRecord(raw) || !isRecord(raw.projects)) {
    errors.push(detail('versions.json', 'VERSIONS_FORMAT', 'versions.json 需要 projects 对象'))
    return {}
  }
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== 1) {
    errors.push(detail('versions.json', 'VERSIONS_FORMAT', 'schemaVersion 只支持 1'))
  }

  const entries = Object.entries(raw.projects)
  const hasQualified = entries.some(([key]) => key.includes('/'))
  const hasShort = entries.some(([key]) => !key.includes('/'))
  if (hasQualified && hasShort) {
    errors.push(detail('versions.json', 'VERSIONS_MIXED', '短键与全限定键不能混用'))
    return {}
  }

  const result: Record<string, string> = {}
  for (const [key, value] of entries) {
    if (typeof value !== 'string' || !SEMVER.test(value)) {
      errors.push(detail(`versions.json.projects.${key}`, 'VERSIONS_SEMVER', `版本号不是 semver: ${String(value)}`))
      continue
    }
    let project: Project | undefined
    if (key.includes('/')) {
      project = projects.find(item => item.qualifiedId === key)
    } else {
      const matches = projects.filter(item => item.id === key)
      if (matches.length === 1) {
        project = matches[0]
      } else if (matches.length > 1) {
        errors.push(detail(`versions.json.projects.${key}`, 'VERSIONS_AMBIGUOUS', `短名歧义: ${key}`))
        continue
      }
    }
    if (!project) {
      errors.push(detail(`versions.json.projects.${key}`, 'VERSIONS_PROJECT', `工程不存在: ${key}`))
      continue
    }
    result[project.qualifiedId] = value
  }
  return result
}

function parseNginx(raw: Record<string, unknown>, errors: ErrorDetail[]): NginxConfig | undefined {
  if (raw.nginx === undefined) {
    return undefined
  }
  if (!isRecord(raw.nginx)) {
    errors.push(detail('nginx', 'NGINX_CONFIG', 'nginx 必须是对象'))
    return undefined
  }
  const value = raw.nginx
  checkKeys(
    value,
    ['webRoot', 'listen', 'serverName', 'apiUpstream', 'apiPrefix', 'directProxyPrefixes', 'clientMaxBodySize', 'proxyReadTimeoutSeconds', 'websocketRoutes'],
    'nginx',
    'nginx',
    errors,
  )
  const nginx: NginxConfig = { webRoot: '' }

  if (typeof value.webRoot !== 'string' || !value.webRoot.trim()) {
    errors.push(detail('nginx.webRoot', 'NGINX_CONFIG', 'nginx.webRoot 必填（服务器上的静态资源根目录，绝对路径）'))
  } else if (!path.isAbsolute(value.webRoot) || value.webRoot.split('/').includes('..')) {
    errors.push(detail('nginx.webRoot', 'NGINX_CONFIG', 'nginx.webRoot 必须是绝对路径且不含 ..'))
  } else {
    nginx.webRoot = value.webRoot.trim()
  }

  if (value.listen !== undefined) {
    if (typeof value.listen !== 'number' || !isPort(value.listen)) {
      errors.push(detail('nginx.listen', 'NGINX_CONFIG', 'nginx.listen 必须是 1-65535 的整数'))
    } else {
      nginx.listen = value.listen
    }
  }
  if (value.serverName !== undefined) {
    if (typeof value.serverName !== 'string' || !value.serverName.trim()) {
      errors.push(detail('nginx.serverName', 'NGINX_CONFIG', 'nginx.serverName 不能为空字符串'))
    } else {
      nginx.serverName = value.serverName.trim()
    }
  }
  if (value.apiUpstream !== undefined) {
    if (typeof value.apiUpstream !== 'string' || !value.apiUpstream.trim()) {
      errors.push(detail('nginx.apiUpstream', 'NGINX_CONFIG', 'nginx.apiUpstream 必须是非空字符串（如 http://127.0.0.1:9005）'))
    } else {
      nginx.apiUpstream = value.apiUpstream.trim()
    }
  }
  if (value.apiPrefix !== undefined) {
    if (typeof value.apiPrefix !== 'string' || !value.apiPrefix.trim()) {
      errors.push(detail('nginx.apiPrefix', 'NGINX_CONFIG', 'nginx.apiPrefix 必须是非空字符串'))
    } else {
      nginx.apiPrefix = value.apiPrefix.trim()
    }
  }
  if (value.directProxyPrefixes !== undefined) {
    if (!Array.isArray(value.directProxyPrefixes) || value.directProxyPrefixes.some(item => typeof item !== 'string' || !item.trim())) {
      errors.push(detail('nginx.directProxyPrefixes', 'NGINX_CONFIG', 'nginx.directProxyPrefixes 必须是字符串数组'))
    } else {
      nginx.directProxyPrefixes = value.directProxyPrefixes.map(item => item.trim())
    }
  }
  if (value.clientMaxBodySize !== undefined) {
    if (typeof value.clientMaxBodySize !== 'string' || !value.clientMaxBodySize.trim()) {
      errors.push(detail('nginx.clientMaxBodySize', 'NGINX_CONFIG', 'nginx.clientMaxBodySize 必须是非空字符串（如 100m）'))
    } else {
      nginx.clientMaxBodySize = value.clientMaxBodySize.trim()
    }
  }
  if (value.proxyReadTimeoutSeconds !== undefined) {
    if (typeof value.proxyReadTimeoutSeconds !== 'number' || !Number.isInteger(value.proxyReadTimeoutSeconds) || value.proxyReadTimeoutSeconds < 1) {
      errors.push(detail('nginx.proxyReadTimeoutSeconds', 'NGINX_CONFIG', 'nginx.proxyReadTimeoutSeconds 必须是正整数（秒）'))
    } else {
      nginx.proxyReadTimeoutSeconds = value.proxyReadTimeoutSeconds
    }
  }
  if (value.websocketRoutes !== undefined) {
    if (!Array.isArray(value.websocketRoutes)) {
      errors.push(detail('nginx.websocketRoutes', 'NGINX_CONFIG', 'nginx.websocketRoutes 必须是数组'))
    } else {
      const routes: NginxWebSocketRoute[] = []
      value.websocketRoutes.forEach((entry, index) => {
        const where = `nginx.websocketRoutes[${index}]`
        if (!isRecord(entry)) {
          errors.push(detail(where, 'NGINX_CONFIG', 'websocketRoutes 条目必须是对象'))
          return
        }
        checkKeys(entry, ['path', 'upstream', 'stripPrefix', 'readTimeoutSeconds', 'accessLog'], where, where, errors)
        if (typeof entry.path !== 'string' || !entry.path.trim()) {
          errors.push(detail(`${where}.path`, 'NGINX_CONFIG', 'websocket 路由 path 必填（如 /ws/chat/）'))
          return
        }
        if (typeof entry.upstream !== 'string' || !entry.upstream.trim()) {
          errors.push(detail(`${where}.upstream`, 'NGINX_CONFIG', 'websocket 路由 upstream 必填（如 http://127.0.0.1:9010）'))
          return
        }
        if (entry.stripPrefix !== undefined && typeof entry.stripPrefix !== 'boolean') {
          errors.push(detail(`${where}.stripPrefix`, 'NGINX_CONFIG', 'stripPrefix 必须是布尔值'))
          return
        }
        if (entry.accessLog !== undefined && typeof entry.accessLog !== 'boolean') {
          errors.push(detail(`${where}.accessLog`, 'NGINX_CONFIG', 'accessLog 必须是布尔值'))
          return
        }
        if (entry.readTimeoutSeconds !== undefined && (typeof entry.readTimeoutSeconds !== 'number' || !Number.isInteger(entry.readTimeoutSeconds) || entry.readTimeoutSeconds < 1)) {
          errors.push(detail(`${where}.readTimeoutSeconds`, 'NGINX_CONFIG', 'readTimeoutSeconds 必须是正整数（秒）'))
          return
        }
        routes.push({
          path: entry.path.trim(),
          upstream: entry.upstream.trim(),
          stripPrefix: entry.stripPrefix as boolean | undefined,
          readTimeoutSeconds: entry.readTimeoutSeconds as number | undefined,
          accessLog: entry.accessLog as boolean | undefined,
        })
      })
      nginx.websocketRoutes = routes
    }
  }
  return nginx
}

function parseReleaseDefaults(raw: Record<string, unknown>, errors: ErrorDetail[], root: string): ReleaseDefaults {
  const defaults: ReleaseDefaults = {
    layout: 'versioned',
    outDir: 'release',
    devOutDir: 'release-dev',
    modeDirs: {},
    keep: 5,
    strategy: 'project',
    // 默认 <outDir>/packages；若用户显式配置 release.packOutDir 则以配置为准
    packOutDir: 'release/packages',
    hooks: {},
  }
  if (raw.release === undefined) {
    return defaults
  }
  if (!isRecord(raw.release)) {
    errors.push(detail('release', 'RELEASE_DEFAULTS', 'release 必须是对象'))
    return defaults
  }
  checkKeys(raw.release, ['layout', 'outDir', 'devOutDir', 'modeDirs', 'keep', 'strategy', 'packOutDir', 'hooks'], 'release', 'release', errors)
  const value = raw.release as {
    layout?: 'flat' | 'versioned'
    outDir?: string
    devOutDir?: string
    modeDirs?: Record<string, string>
    keep?: number
    strategy?: 'project' | 'snapshot'
    packOutDir?: string
    hooks?: unknown
  }
  if (value.layout === 'flat' || value.layout === 'versioned') {
    defaults.layout = value.layout
  }
  if (value.strategy !== undefined) {
    if (value.strategy === 'project' || value.strategy === 'snapshot') {
      defaults.strategy = value.strategy
    } else {
      errors.push(detail('release.strategy', 'RELEASE_STRATEGY', `release.strategy 仅支持 project | snapshot，收到: ${String(value.strategy)}`))
    }
  }
  if (typeof value.outDir === 'string' && value.outDir.trim()) {
    defaults.outDir = value.outDir.trim()
  }
  if (typeof value.devOutDir === 'string' && value.devOutDir.trim()) {
    defaults.devOutDir = value.devOutDir.trim()
  }
  let packOutDirExplicit = false
  if (value.packOutDir !== undefined) {
    if (typeof value.packOutDir !== 'string' || !value.packOutDir.trim()) {
      errors.push(detail('release.packOutDir', 'RELEASE_DEFAULTS', 'release.packOutDir 必须是非空字符串（仅打包输出根目录；默认 <release.outDir>/packages）'))
    } else {
      defaults.packOutDir = value.packOutDir.trim()
      packOutDirExplicit = true
    }
  }
  if (!packOutDirExplicit) {
    defaults.packOutDir = path.join(defaults.outDir, 'packages')
  } else {
    const packRoot = path.resolve(root, defaults.packOutDir)
    const reserved: Array<[string, string]> = [
      [path.resolve(root, defaults.outDir), 'release.outDir'],
      [path.resolve(root, defaults.devOutDir), 'release.devOutDir'],
      [root, '工作区根'],
    ]
    for (const [candidate, label] of reserved) {
      if (packRoot === candidate) {
        errors.push(
          detail(
            'release.packOutDir',
            'RELEASE_DEFAULTS',
            `release.packOutDir 不能等于 ${label}（${defaults.packOutDir}）；仅打包目录会与正式发布归档冲突`,
          ),
        )
        break
      }
    }
  }
  if (value.modeDirs !== undefined) {
    if (!isRecord(value.modeDirs)) {
      errors.push(detail('release.modeDirs', 'RELEASE_MODES', 'modeDirs 必须是对象'))
    } else {
      for (const [mode, dir] of Object.entries(value.modeDirs)) {
        if (mode === 'dev' || mode === 'prod') {
          errors.push(detail(`release.modeDirs.${mode}`, 'RELEASE_MODES', 'dev / prod 的目录由 devOutDir / outDir 决定'))
          continue
        }
        if (!isValidModeName(mode)) {
          errors.push(detail(`release.modeDirs.${mode}`, 'RELEASE_MODES', '模式名必须是 kebab-case'))
          continue
        }
        if (typeof dir !== 'string' || !dir.trim() || path.isAbsolute(dir)) {
          errors.push(detail(`release.modeDirs.${mode}`, 'RELEASE_MODES', '目录必须是相对路径'))
          continue
        }
        defaults.modeDirs[mode] = dir.trim()
      }
    }
  }
  if (typeof value.keep === 'number' && Number.isInteger(value.keep) && value.keep >= 1) {
    defaults.keep = value.keep
  }
  if (value.hooks !== undefined) {
    if (!isRecord(value.hooks)) {
      errors.push(detail('release.hooks', 'RELEASE_HOOKS', 'release.hooks 必须是对象（支持 afterPack / afterRelease 函数）'))
    } else {
      const hooks: ReleaseHooks = {}
      for (const key of Object.keys(value.hooks)) {
        if (key !== 'afterPack' && key !== 'afterRelease') {
          errors.push(detail(`release.hooks.${key}`, 'RELEASE_HOOKS', `release.hooks 只支持 afterPack / afterRelease，收到: ${key}`))
        }
      }
      for (const key of ['afterPack', 'afterRelease'] as const) {
        const hook = value.hooks[key]
        if (hook === undefined) {
          continue
        }
        if (typeof hook !== 'function') {
          errors.push(detail(`release.hooks.${key}`, 'RELEASE_HOOKS', `release.hooks.${key} 必须是函数`))
          continue
        }
        hooks[key] = hook as ReleaseHook
      }
      defaults.hooks = hooks
    }
  }
  return defaults
}

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

function checkKeys(
  value: Record<string, unknown>,
  allowed: string[],
  pathPrefix: string,
  where: string,
  errors: ErrorDetail[],
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      errors.push(detail(`${pathPrefix}.${key}`, 'UNKNOWN_FIELD', `${where} 出现未知字段: ${key}`))
    }
  }
}

function isPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65535
}

function detail(pathValue: string, code: string, message: string): ErrorDetail {
  return { path: pathValue, code, message }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export type { OrkitConfig, ProjectConfig, RepoConfig }
