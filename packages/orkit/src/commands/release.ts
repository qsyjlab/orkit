import { toLocalDateTimeString } from '../time.ts'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

import { loadWorkspace, resolveVersion, selectProjects } from '../config.ts'
import { ConfigError, UsageError } from '../errors.ts'
import { ensureDir, stageOutputs, toPosix, updateCurrentLink, writeSha256Sums } from '../fs-utils.ts'
import { buildLayers } from '../graph.ts'
import { acquireLock } from '../lock.ts'
import { resolveReleaseRoot } from '../mode.ts'
import { runPackOnly } from '../pack-release.ts'
import { buildReleaseHookContext, invokeReleaseHook, rescanProjectArchive } from '../release-hooks.ts'
import { askReleasePlan, canPrompt, cancelledRelease } from '../prompt.ts'
import type { ReleaseVersionLevel } from '../prompt.ts'
import { runSnapshotRelease } from '../snapshot-release.ts'
import { ensureStateLayout, readReleaseState, statePath, writeReleaseState } from '../state.ts'
import { resolveCommand, runTask } from '../tasks.ts'
import { applyVersionBumps, normalizeBump, planVersionBumps } from '../version.ts'
import type { BumpPlan } from '../version.ts'
import type { CommandContext, CommandResult } from '../context.ts'
import type {
  ManifestArtifact,
  ManifestFailure,
  ManifestProject,
  Mode,
  Project,
  ReleaseManifest,
  Repo,
  Workspace,
} from '../types.ts'

export interface ReleaseOptions {
  /** 模式名；CLI 默认 'prod'。 */
  mode: Mode
  /** 显式发布集；默认空数组（全部 release.enabled 工程）。 */
  projects: string[]
  /** 只打印计划不写文件；默认 false。 */
  dryRun: boolean
  /** 跳过构建直接归档；默认 false。 */
  skipBuild: boolean
  /** 非 dev 模式允许脏仓；默认 false。 */
  allowDirty: boolean
  /** 允许覆盖版本目录；默认 false。dev 模式本身总是覆盖。 */
  overwrite: boolean
  /** 任一工程失败立即停止；默认 false（跨工程继续）。 */
  failFast: boolean
  /** 只发布受影响工程；默认 false（Phase 0 未实现）。 */
  affected: boolean
  /** 版本升级类型 patch|minor|major；默认无。 */
  bump?: string
  /** 发布策略覆盖：project | snapshot；默认取配置 release.strategy（再默认 project）。 */
  strategy?: string
  /** snapshot：无论版本是否变化，发布全部启用工程。 */
  force?: boolean
  /** snapshot：确认清空 outDir 重建。 */
  yes?: boolean
  /** 仅打包：不升版本、不读/写版本文件、不改 current/发布状态；输出到 <release.packOutDir>/<releaseId>/（packOutDir 默认 <outDir>/packages，即 release/packages/<releaseId>/）或 --pack-dir */
  packOnly?: boolean
  /** 禁用 TTY 交互提示（版本选择/清空确认）；--json、非 TTY、CI 环境自动禁用 */
  noPrompt?: boolean
  /** 仅打包目录（相对工作区根，或绝对路径）；默认 <release.packOutDir>/<releaseId>（默认 release/packages/<releaseId>） */
  packDir?: string
}

interface RepoState {
  commit: string | null
  branch: string | null
  dirty: boolean
}

export async function releaseCommand(context: CommandContext, options: ReleaseOptions): Promise<CommandResult> {
  if (options.affected) {
    throw new UsageError('--affected 在 Phase 0 尚未实现（计划 Phase 1）')
  }

  const workspace = await loadWorkspace(context.cwd)
  for (const warning of workspace.warnings) {
    context.logger.warn(warning)
  }

  const mode = options.mode

  const strategy = options.strategy ?? workspace.releaseDefaults.strategy
  if (strategy !== 'project' && strategy !== 'snapshot') {
    throw new UsageError(`--strategy 只支持 project | snapshot，收到: ${String(strategy)}`)
  }
  if (options.packOnly) {
    if (options.bump) {
      throw new UsageError('--pack-only 与 --bump 不能同时使用：仅打包不会升级版本')
    }
    return runPackOnly(workspace, context, {
      strategy,
      mode,
      projects: options.projects,
      dryRun: options.dryRun,
      skipBuild: options.skipBuild,
      failFast: options.failFast,
      packDir: options.packDir,
      yes: options.yes === true,
    })
  }

  if (strategy === 'snapshot') {
    return runSnapshotRelease(workspace, context, {
      mode,
      projects: options.projects,
      dryRun: options.dryRun,
      skipBuild: options.skipBuild,
      allowDirty: options.allowDirty,
      failFast: options.failFast,
      force: options.force === true,
      yes: options.yes === true,
      bump: options.bump,
      noPrompt: options.noPrompt,
      packDir: options.packDir,
    })
  }

  const releaseRoot = resolveReleaseRoot(workspace, mode)

  const selected = selectProjects(workspace, options.projects)
  let participants = selected.filter(project => project.release.enabled)
  if (options.projects.length > 0) {
    const disabled = selected.filter(project => !project.release.enabled)
    if (disabled.length > 0) {
      throw new ConfigError('发布集包含未启用的工程', [
        {
          path: '--project',
          code: 'RELEASE_DISABLED',
          message: disabled.map(project => project.qualifiedId).join(', '),
        },
      ])
    }
  }
  if (participants.length === 0) {
    throw new ConfigError('没有参与发布的工程（release.enabled）', [])
  }

  assertUniqueArchiveKeys(participants)

  const layouts = new Set(participants.map(project => project.release.layout ?? workspace.releaseDefaults.layout))
  if (layouts.size > 1) {
    throw new ConfigError('暂不支持同一发布集混合 flat / versioned 布局', [])
  }
  const layout = [...layouts][0] ?? 'versioned'

  // ---------------- 版本选择（TTY 交互） ----------------
  // 顶层菜单 + 逐模块矩阵（a1e29b8 之后）：每个工程可独立选 patch/minor/major/不升；
  // 逐模块选择时只发布「被选升级」的工程（未选的工程本次不参与，避免 VERSION_EXISTS 等无谓冲突）。
  let bumpRaw = options.bump
  let levelByProject: Map<string, ReleaseVersionLevel> | undefined
  if (!bumpRaw && canPrompt(context, { noPrompt: options.noPrompt })) {
    const before = participants
    const plan = await askReleasePlan({
      strategy: 'project',
      items: before.map(project => ({
        label: project.qualifiedId,
        version: resolveVersion(workspace, project),
        pinned: Boolean(project.release.version),
      })),
    })
    if (plan.action === 'cancel') {
      return cancelledRelease(context, '已取消发布：未修改任何文件')
    }
    if (plan.action === 'pack') {
      return runPackOnly(workspace, context, {
        strategy: 'project',
        mode,
        projects: options.projects,
        dryRun: options.dryRun,
        skipBuild: options.skipBuild,
        failFast: options.failFast,
        packDir: options.packDir,
        yes: options.yes === true,
      })
    }
    levelByProject = new Map(before.map((project, index) => [project.qualifiedId, plan.levels[index] ?? 'none']))
    const chosen = before.filter(project => (levelByProject?.get(project.qualifiedId) ?? 'none') !== 'none')
    if (chosen.length > 0) {
      // 只升/只发选了级别的工程；全部选了级别时 chosen == before（等价原全量发布）
      participants = chosen
    } else {
      levelByProject = undefined
    }
  }

  let bumpPlans: BumpPlan[] = []
  if (bumpRaw) {
    bumpPlans = planVersionBumps(workspace, participants, normalizeBump(bumpRaw))
  } else if (levelByProject) {
    for (const project of participants) {
      const level = levelByProject.get(project.qualifiedId) ?? 'none'
      if (level !== 'none') {
        bumpPlans.push(...planVersionBumps(workspace, [project], level))
      }
    }
  }
  const bumped = new Map(bumpPlans.map(plan => [plan.projectId, plan.to]))

  const versions = new Map<string, string>()
  const missingVersions: string[] = []
  for (const project of participants) {
    const version = bumped.get(project.qualifiedId) ?? resolveVersion(workspace, project)
    if (!version) {
      missingVersions.push(project.qualifiedId)
    } else {
      versions.set(project.qualifiedId, version)
    }
  }
  if (missingVersions.length > 0) {
    throw new ConfigError('发布版本缺失', missingVersions.map(projectId => ({
      path: `projects.${projectId}`,
      code: 'VERSION_MISSING',
      message: 'release.version、versions.json 或工程根 package.json 未声明版本',
    })))
  }

  const repos = uniqueRepos(participants)
  const repoStates = new Map<string, RepoState>()
  for (const repo of repos) {
    repoStates.set(repo.id, readRepoState(repo.absPath))
  }

  const createdAt = new Date()
  const releaseId = makeReleaseId(createdAt)
  const order = buildLayers(workspace, participants)
    .flat()
    .filter(project => participants.includes(project))
  const manifestPath = path.join(releaseRoot, 'manifest.json')

  if (options.dryRun) {
    logBumpPlans(context, bumpPlans, true)
    const data = {
      ...(buildDryRunData(workspace, order, versions, mode, layout, releaseRoot) as Record<string, unknown>),
      bumps: bumpPlans,
    }
    if (!context.json) {
      context.logger.info(`模式 ${mode}${options.skipBuild ? '（skip-build）' : ''}；归档根 ${releaseRoot}`)
      for (const project of order) {
        const command = options.skipBuild ? '(skip-build)' : describeBuildCommand(project, mode)
        context.logger.info(
          `${project.qualifiedId} ${versions.get(project.qualifiedId)} -> ${path.join(
            releaseRoot,
            project.id,
            versions.get(project.qualifiedId) ?? '',
          )}；build=${command}`,
        )
      }
    }
    return { ok: true, exitCode: 0, data }
  }

  ensureStateLayout(workspace)
  ensureDir(releaseRoot)
  const tmpRoot = statePath(workspace, 'tmp', `release-${releaseId}`)
  const releaseLock = acquireLock(statePath(workspace, 'locks', 'release.lock'))

  const failures: ManifestFailure[] = []
  const succeeded: ManifestProject[] = []
  const publishedVersions: Record<string, string> = {}
  const failedIds = new Set<string>()
  const dirtyBlocked = new Set<string>()
  let appliedBumps: BumpPlan[] = []
  // 每个成功归档工程的归档目录（afterRelease 钩子后重扫 / 重写 SHA256SUMS 用）
  const archiveTargets = new Map<string, string>()

  try {
    if (mode !== 'dev' && !options.allowDirty) {
      for (const project of participants) {
        const state = repoStates.get(project.repoId)
        if (state?.dirty) {
          dirtyBlocked.add(project.qualifiedId)
          failedIds.add(project.qualifiedId)
          failures.push({
            id: project.qualifiedId,
            code: 'DIRTY_REPO',
            message: `仓库 ${project.repoId} 存在未提交变更；使用 --allow-dirty 允许发布`,
          })
          context.logger.warn(`${project.qualifiedId} 跳过：仓库 ${project.repoId} 为脏`)
        }
      }
    }

    const applicableBumps = bumpPlans.filter(plan => !dirtyBlocked.has(plan.projectId))
    if (applicableBumps.length > 0) {
      applyVersionBumps(workspace, applicableBumps)
    }
    appliedBumps = applicableBumps
    logBumpPlans(context, applicableBumps, false)
    for (const plan of bumpPlans) {
      if (dirtyBlocked.has(plan.projectId)) {
        context.logger.warn(`bump 跳过 ${plan.projectId}：仓库为脏`)
      }
    }

    for (const project of order) {
      if (dirtyBlocked.has(project.qualifiedId)) {
        continue
      }

      const version = versions.get(project.qualifiedId)
      if (!version) {
        continue
      }

      if (project.dependsOn.some(dependencyId => failedIds.has(dependencyId))) {
        failures.push({
          id: project.qualifiedId,
          code: 'DEPENDENCY_FAILED',
          message: '构建依赖失败，跳过归档',
        })
        failedIds.add(project.qualifiedId)
        continue
      }

      const appRoot = path.join(releaseRoot, project.id)
      const versionDir = path.join(appRoot, version)

      if (mode !== 'dev' && layout === 'versioned' && fs.existsSync(versionDir)) {
        failures.push({
          id: project.qualifiedId,
          code: 'VERSION_EXISTS',
          message: `版本目录已存在，拒绝覆盖: ${versionDir}`,
        })
        failedIds.add(project.qualifiedId)
        continue
      }

      if (!options.skipBuild) {
        try {
          const record = await runTask(workspace, project, 'build', mode, {
            logger: context.logger,
            quiet: context.quiet,
            profile: context.profile,
          })
          if (record.status !== 'succeeded') {
            failures.push({
              id: project.qualifiedId,
              code: 'BUILD_FAILED',
              message: `构建失败，退出码 ${record.exitCode ?? 'null'}`,
            })
            failedIds.add(project.qualifiedId)
            if (options.failFast) {
              break
            }
            continue
          }
        } catch (error) {
          failures.push({
            id: project.qualifiedId,
            code: 'BUILD_FAILED',
            message: (error as Error).message,
          })
          failedIds.add(project.qualifiedId)
          if (options.failFast) {
            break
          }
          continue
        }
      }

      try {
        const staging = path.join(tmpRoot, archiveKey(project))
        fs.rmSync(staging, { recursive: true, force: true })
        ensureDir(staging)

        const artifacts = stageOutputs(project.absRoot, project.outputs, mode, staging)
        writeSha256Sums(staging, artifacts)

        ensureDir(appRoot)
        const targetDir = layout === 'versioned' ? versionDir : appRoot
        fs.rmSync(targetDir, { recursive: true, force: true })
        fs.renameSync(staging, targetDir)

        if (layout === 'versioned') {
          updateCurrentLink(appRoot, version)
        }
        archiveTargets.set(project.qualifiedId, targetDir)

        const manifestArtifacts: ManifestArtifact[] = artifacts.map(artifact => ({
          path:
            layout === 'versioned'
              ? `${project.id}/${version}/${artifact.path}`
              : `${project.id}/${artifact.path}`,
          size: artifact.size,
          sha256: artifact.sha256,
        }))

        succeeded.push({
          id: project.qualifiedId,
          version,
          dir: project.root,
          current: layout === 'versioned' ? `${project.id}/current` : undefined,
          artifacts: manifestArtifacts,
        })
        publishedVersions[project.qualifiedId] = version

        context.logger.info(
          `${project.qualifiedId} ${version} 归档完成（${manifestArtifacts.length} 个产物）`,
        )
      } catch (error) {
        failures.push({
          id: project.qualifiedId,
          code: (error as Error).message.includes('产物') ? 'OUTPUT_MISSING' : 'ARCHIVE_FAILED',
          message: (error as Error).message,
        })
        failedIds.add(project.qualifiedId)
        if (options.failFast) {
          break
        }
      }
    }

    // ---------------- 产物钩子（afterRelease）：产物落盘后、manifest 写入前 ----------------
    const afterReleaseHook = workspace.releaseDefaults.hooks.afterRelease
    if (afterReleaseHook && succeeded.length > 0) {
      const statusBeforeHook: 'success' | 'partial' | 'failed' =
        failures.length === 0 ? 'success' : succeeded.length > 0 ? 'partial' : 'failed'
      const hookContext = buildReleaseHookContext({
        kind: 'release',
        workspaceRoot: workspace.root,
        dir: releaseRoot,
        releaseId,
        mode,
        strategy: 'project',
        layout,
        status: statusBeforeHook,
        manifestPath,
        projects: succeeded,
        log: message => context.logger.info(message),
      })
      const hookError = await invokeReleaseHook(afterReleaseHook, hookContext)
      // 钩子可能改名/增删归档目录内的文件：重扫、重写 SHA256SUMS，并更新 manifest 的 path/size/sha256
      let rescanError: string | undefined
      try {
        for (const project of succeeded) {
          const targetDir = archiveTargets.get(project.id)
          if (!targetDir || !fs.existsSync(targetDir)) {
            throw new Error(`钩子执行后归档目录不存在: ${targetDir ?? project.id}`)
          }
          const relativeArtifacts = rescanProjectArchive(targetDir)
          writeSha256Sums(targetDir, relativeArtifacts)
          // 归档目录相对 releaseRoot（versioned: <shortId>/<version>；flat: <shortId>）
          const prefix = toPosix(path.relative(releaseRoot, targetDir))
          project.artifacts = relativeArtifacts.map(artifact => ({
            path: `${prefix}/${artifact.path}`,
            size: artifact.size,
            sha256: artifact.sha256,
          }))
        }
      } catch (error) {
        rescanError = error instanceof Error ? error.message : String(error)
      }
      const hookFailure = hookError ?? (rescanError ? `重扫产物失败: ${rescanError}` : undefined)
      if (hookFailure) {
        failures.push({ id: 'release.hooks.afterRelease', code: 'HOOK_FAILED', message: hookFailure })
        context.logger.error(`afterRelease 钩子失败: ${hookFailure}`)
      }
    }

    const status: ReleaseManifest['status'] =
      failures.length === 0 ? 'success' : succeeded.length > 0 ? 'partial' : 'failed'

    const manifest: ReleaseManifest = {
      schemaVersion: 1,
      releaseId,
      mode,
      strategy: 'project',
      layout,
      createdAt: toLocalDateTimeString(createdAt),
      status,
      configHash: `sha256:${workspace.configHash}`,
      versions: publishedVersions,
      repos: Object.fromEntries(
        repos.map(repo => {
          const state = repoStates.get(repo.id)
          return [repo.id, { commit: state?.commit ?? null, branch: state?.branch ?? null, dirty: state?.dirty ?? false }]
        }),
      ),
      projects: succeeded,
      failures,
      toolchain: { node: process.version },
    }

    writeManifest(workspace, releaseRoot, manifest, mode)

    const data = {
      releaseId,
      mode,
      layout,
      status,
      releaseRoot,
      manifestPath,
      projects: succeeded,
      failures,
      bumps: appliedBumps,
      dryRun: false,
    }

    if (!context.json) {
      context.logger.success(
        `release 完成: ${succeeded.length} 成功 / ${failures.length} 失败（${status}）`,
      )
      context.logger.info(`manifest: ${manifestPath}`)
    }

    return {
      ok: failures.length === 0,
      exitCode: failures.length === 0 ? 0 : 1,
      data,
      error:
        failures.length === 0
          ? undefined
          : { code: 'RELEASE_FAILED', message: `${failures.length} 个工程发布失败`, details: failures },
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
    releaseLock()
  }
}

function writeManifest(
  workspace: Workspace,
  releaseRoot: string,
  manifest: ReleaseManifest,
  mode: Mode,
): void {
  const manifestPath = path.join(releaseRoot, 'manifest.json')
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true })
  const temporary = `${manifestPath}.tmp-${process.pid}`
  fs.writeFileSync(temporary, `${JSON.stringify(manifest, null, 2)}\n`)
  fs.renameSync(temporary, manifestPath)

  if (mode === 'dev') {
    return
  }

  const historyDir = path.join(releaseRoot, 'history')
  fs.mkdirSync(historyDir, { recursive: true })
  fs.writeFileSync(
    path.join(historyDir, `${manifest.releaseId}.json`),
    `${JSON.stringify(manifest, null, 2)}\n`,
  )

  const previous = readReleaseState(workspace, mode)
  writeReleaseState(workspace, mode, {
    schemaVersion: 1,
    updatedAt: toLocalDateTimeString(),
    versions: { ...(previous?.versions ?? {}), ...manifest.versions },
    releaseId: manifest.releaseId,
  })
}

function buildDryRunData(
  workspace: Workspace,
  order: Project[],
  versions: Map<string, string>,
  mode: Mode,
  layout: string,
  releaseRoot: string,
): unknown {
  return {
    dryRun: true,
    mode,
    layout,
    releaseRoot,
    manifestHash: workspace.manifestHash,
    projects: order.map(project => ({
      id: project.qualifiedId,
      version: versions.get(project.qualifiedId),
      dir: project.root,
      build: describeBuildCommand(project, mode),
      outputs: project.outputs.map(output => output.path),
      target:
        layout === 'versioned'
          ? path.join(releaseRoot, project.id, versions.get(project.qualifiedId) ?? '')
          : path.join(releaseRoot, project.id),
    })),
  }
}

function describeBuildCommand(project: Project, mode: Mode): string {
  return resolveCommand(project, 'build', mode) ?? '(未配置)'
}

function logBumpPlans(context: CommandContext, plans: BumpPlan[], dryRun: boolean): void {
  for (const plan of plans) {
    const targets = [plan.packageJson ? 'package.json' : null, plan.versionsJson ? 'versions.json' : null]
      .filter(Boolean)
      .join(' + ')
    context.logger.info(
      `bump ${plan.projectId}: ${plan.from} -> ${plan.to}（${targets || '无'}）${dryRun ? ' [dry-run]' : ''}`,
    )
  }
}

function uniqueRepos(projects: Project[]): Repo[] {
  const byId = new Map<string, Repo>()
  for (const project of projects) {
    if (!byId.has(project.repoId)) {
      byId.set(project.repoId, {
        id: project.repoId,
        path: '',
        absPath: project.repoPath,
        managed: false,
      })
    }
  }
  return [...byId.values()]
}

function readRepoState(dir: string): RepoState {
  const commit = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' })
  if (commit.status !== 0) {
    return { commit: null, branch: null, dirty: false }
  }
  const branch = spawnSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' })
  const status = spawnSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8' })
  return {
    commit: commit.stdout.trim() || null,
    branch: branch.stdout.trim() || null,
    dirty: status.status === 0 && status.stdout.trim().length > 0,
  }
}

function makeReleaseId(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  const stamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('')
  return `${stamp}-${crypto.randomBytes(2).toString('hex')}`
}

function archiveKey(project: Project): string {
  return `${project.repoId}__${project.id}`
}

function assertUniqueArchiveKeys(projects: Project[]): void {
  const seen = new Map<string, string>()
  for (const project of projects) {
    const key = project.id
    const previous = seen.get(key)
    if (previous) {
      throw new ConfigError('归档目录冲突', [
        {
          path: 'projects',
          code: 'ARCHIVE_KEY_DUPLICATE',
          message: `${previous} 与 ${project.qualifiedId} 使用相同的短 id ${key}；多仓重名时暂不支持发布`,
        },
      ])
    }
    seen.set(key, project.qualifiedId)
  }
}
