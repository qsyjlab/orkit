/**
 * snapshot 发布策略（P0-4）：整仓快照式归档，对齐 micro-devkit 的 release 语义。
 *
 * 与 project（逐工程版本化）策略的差异：
 * - 版本源：工作区根 `package.json` 的 `releases` 字段（模块键 → semver）；模块键默认工程 id，可用 `release.module` 指定；
 * - 发布集：版本与上次已发布状态（`.orkit/state/release-state-<mode>.json`）不同的工程；从未发布过的必发；
 *   `--project` 显式指定；`--force` 全量；`dev` 模式不过滤（全部启用工程）；
 * - 归档：**每次清空 outDir 重建**（需 `--yes` 确认；仅打包默认目录 `<outDir>/packages/` 例外保留，供 `--pack-only` 共用发布根）；
 *   versioned 布局产物落 `<outDir>/<to>/<version>/` 并在 `<to>/current` 建软链
 *   （dev 版本目录恒为 `dev`；flat 布局直接落 `<to>` 无版本目录/current）；
 * - 构建：命令来自 `tasks.build[mode]`，在**仓库根**（project.repoPath）执行（对齐根 package.json 脚本）；
 * - 产物规则：`release.artifacts[]` 的 `from`（相对仓库根；字符串可含 `{mode}`；或 `{ prod, dev? }` 按模式取值）、`to`（相对 outDir）、
 *   `exclude`（glob 命中多文件时按子串排除，取字典序最大者，如按版本号取最新 jar）；
 * - dev/prod 共用 outDir；dev 不写发布状态、不碰版本；非 dev 写 history/ 与 release-state-<mode>.json；
 * - 元数据：`release-info.json`（releasedAt/mode/versioned/modules，兼容 micro-devkit 字段）+ `manifest.json`（含每个产物 sha256/size）+
 *   非 dev 的 `history/<releaseId>.json`。
 *
 * 缺产物默认记失败（`OUTPUT_MISSING`），`--fail-fast` 遇首个失败即停；其余工程继续，manifest 标 partial。
 */
import { toLocalDateTimeString } from './time.ts'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

import { renderArtifactTarget, usesVersionPlaceholder } from './artifact-template.ts'
import type { ArtifactTemplateContext } from './artifact-template.ts'
import { selectProjects } from './config.ts'
import { ConfigError, UsageError } from './errors.ts'
import { atomicWriteJson, ensureDir, toPosix } from './fs-utils.ts'
import { buildLayers } from './graph.ts'
import { sha256File } from './hash.ts'
import { acquireLock } from './lock.ts'
import { runPackOnly } from './pack-release.ts'
import { askConfirm, askReleasePlan, canPrompt, cancelledRelease, createPromptSession } from './prompt.ts'
import { artifactScanRootForCopied, buildReleaseHookContext, invokeReleaseHook, rescanArtifactRoots } from './release-hooks.ts'
import type { ArtifactScanRoot } from './release-hooks.ts'
import type { PromptSession, ReleaseVersionLevel } from './prompt.ts'
import { copySnapshotArtifact, resolveSnapshotFrom, resolveSnapshotSource } from './snapshot-artifacts.ts'
import { readReleaseState, statePath, writeReleaseState } from './state.ts'
import { resolveCommand, runTask } from './tasks.ts'
import { bumpVersion, normalizeBump } from './version.ts'
import type { CommandContext, CommandResult } from './context.ts'
import type {
  ManifestArtifact,
  ManifestFailure,
  ManifestProject,
  Project,
  ReleaseArtifactRule,
  ReleaseManifest,
  SnapshotArtifactSource,
  Workspace,
} from './types.ts'

const SEMVER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/

export { copySnapshotArtifact, resolveSnapshotFrom, resolveSnapshotSource } from './snapshot-artifacts.ts'
export type { CopiedArtifact, SnapshotSource } from './snapshot-artifacts.ts'

export interface SnapshotReleaseOptions {
  /** 模式（dev / prod / 自定义） */
  mode: string
  /** 显式发布集（空 = 按策略自动判定） */
  projects: string[]
  dryRun: boolean
  skipBuild: boolean
  allowDirty: boolean
  failFast: boolean
  force: boolean
  yes: boolean
  /** 版本升级类型 patch|minor|major：自动改写根 package.json 的 releases[module]（不自动 commit）；默认无 */
  bump?: string
  /** 交互：禁用版本选择与清空确认（--json / 非 TTY / CI 时自动禁用） */
  noPrompt?: boolean
  /** 交互选择「仅打包」时透传的自定义打包目录（相对工作区根） */
  packDir?: string
}

interface RepoState {
  commit: string | null
  branch: string | null
  dirty: boolean
}

export async function runSnapshotRelease(
  workspace: Workspace,
  context: CommandContext,
  options: SnapshotReleaseOptions,
): Promise<CommandResult> {
  const session = canPrompt(context, { noPrompt: options.noPrompt }) ? createPromptSession() : undefined
  try {
    return await runSnapshotReleaseInner(workspace, context, options, session)
  } finally {
    session?.close()
  }
}

async function runSnapshotReleaseInner(
  workspace: Workspace,
  context: CommandContext,
  options: SnapshotReleaseOptions,
  session?: PromptSession,
): Promise<CommandResult> {
  const mode = options.mode
  const layout = workspace.releaseDefaults.layout
  // snapshot：dev/prod（及自定义模式）共用 outDir；不使用 devOutDir / modeDirs
  const releaseRoot = path.resolve(workspace.root, workspace.releaseDefaults.outDir)
  // 仅打包默认落在 <outDir>/packages 下；正式发布清空 outDir 时保留它，保证两种产物共用同一个发布根
  const packRoot = path.resolve(workspace.root, workspace.releaseDefaults.packOutDir)
  const packRel = path.relative(releaseRoot, packRoot)
  if (packRel === '') {
    throw new ConfigError('release.packOutDir 不能等于 release.outDir', [
      { path: 'release.packOutDir', code: 'RELEASE_DEFAULTS', message: '仅打包目录不能与正式发布根目录相同' },
    ])
  }
  const preservePackRel =
    !packRel.startsWith('..') && !path.isAbsolute(packRel) ? packRel : undefined

  // ---------------- 发布集与校验 ----------------
  const selected = selectProjects(workspace, options.projects)
  const participants = selected.filter(project => project.release.enabled)
  if (options.projects.length > 0) {
    const disabled = selected.filter(project => !project.release.enabled)
    if (disabled.length > 0) {
      throw new ConfigError('发布集包含未启用的工程', [
        { path: '--project', code: 'RELEASE_DISABLED', message: disabled.map(project => project.qualifiedId).join(', ') },
      ])
    }
  }
  if (participants.length === 0) {
    throw new ConfigError('没有参与发布的工程（release.enabled）', [])
  }

  const releases = readRootReleases(workspace)
  const moduleOf = (project: Project): string => project.release.module ?? project.id

  // 配置本身是 project、但 CLI 用 --strategy=snapshot 临时覆盖时，加载期未做 template/versioned 校验，这里补一次
  if (layout === 'versioned') {
    const versionTemplateErrors: Array<{ path: string; code: string; message: string }> = []
    for (const project of participants) {
      ;(project.release.artifacts ?? []).forEach((rule, index) => {
        if (rule.to && usesVersionPlaceholder(rule.to)) {
          versionTemplateErrors.push({
            path: `projects.${project.qualifiedId}.release.artifacts[${index}].to`,
            code: 'ARTIFACT_TEMPLATE',
            message: `versioned 布局会自动追加 <version>/ 目录，to 模板不能使用 {version}：${rule.to}`,
          })
        }
      })
    }
    if (versionTemplateErrors.length > 0) {
      throw new ConfigError('versioned 布局的产物目标模板不能使用 {version}', versionTemplateErrors)
    }
  }

  const seenModules = new Map<string, string>()
  const missingVersions: Array<{ id: string; module: string }> = []
  const missingArtifacts: string[] = []
  for (const project of participants) {
    const module = moduleOf(project)
    const previous = seenModules.get(module)
    if (previous) {
      throw new ConfigError('snapshot 模块键重复', [
        {
          path: `projects.${project.qualifiedId}.release.module`,
          code: 'SNAPSHOT_MODULE_DUPLICATE',
          message: `模块键 ${module} 与 ${previous} 重复（用 release.module 指定根 releases 中的唯一键）`,
        },
      ])
    }
    seenModules.set(module, project.qualifiedId)
    const version = releases[module]
    if (typeof version !== 'string' || !SEMVER.test(version)) {
      missingVersions.push({ id: project.qualifiedId, module })
    }
    if ((project.release.artifacts ?? []).length === 0) {
      missingArtifacts.push(project.qualifiedId)
    }
  }
  if (missingVersions.length > 0) {
    throw new ConfigError(
      'snapshot 发布版本缺失',
      missingVersions.map(item => ({
        path: `projects.${item.id}`,
        code: 'VERSION_MISSING',
        message: `根 package.json 的 releases 未声明模块 ${item.module} 或不是 semver 版本`,
      })),
    )
  }
  if (missingArtifacts.length > 0) {
    throw new ConfigError(
      'snapshot 缺少归档规则',
      missingArtifacts.map(id => ({
        path: `projects.${id}.release.artifacts`,
        code: 'SNAPSHOT_ARTIFACTS_MISSING',
        message: 'snapshot 策略要求声明 release.artifacts（至少一条 { from, to }）',
      })),
    )
  }

  const ordered = buildLayers(workspace, participants)
    .flat()
    .filter(project => participants.includes(project))

  // ---------------- 版本选择（TTY 交互）与 bump 计算 ----------------
  // 交互（a1e29b8 之后）：顶层菜单 + 逐模块矩阵；每个模块可独立选 patch/minor/major/不升。
  // `--bump`（统一级别，全部参与模块）仍走非交互路径；`--bump` 与矩阵互斥（有 --bump 不弹菜单）。
  let bumpRaw = options.bump
  let interactiveLevels: ReleaseVersionLevel[] | undefined
  if (!bumpRaw && canPrompt(context, { noPrompt: options.noPrompt })) {
    const plan = await askReleasePlan({
      strategy: 'snapshot',
      items: participants.map(project => ({
        label: `${moduleOf(project)}（${project.qualifiedId}）`,
        version: releases[moduleOf(project)] as string,
      })),
      io: session?.get(),
    })
    if (plan.action === 'cancel') {
      return cancelledRelease(context, '已取消发布：未修改任何文件')
    }
    if (plan.action === 'pack') {
      return runPackOnly(workspace, context, {
        strategy: 'snapshot',
        mode,
        projects: options.projects,
        dryRun: options.dryRun,
        skipBuild: options.skipBuild,
        failFast: options.failFast,
        packDir: options.packDir,
        yes: options.yes,
      })
    }
    interactiveLevels = plan.levels
  }
  const bumpType = bumpRaw ? normalizeBump(bumpRaw) : undefined
  let bumpLabel: string | undefined = bumpType
  const effectiveReleases: Record<string, unknown> = { ...releases }
  const bumps: Array<{ projectId: string; module: string; from: string; to: string }> = []
  if (bumpType) {
    for (const project of participants) {
      const module = moduleOf(project)
      const from = releases[module] as string
      const to = bumpVersion(from, bumpType)
      effectiveReleases[module] = to
      bumps.push({ projectId: project.qualifiedId, module, from, to })
    }
  } else if (interactiveLevels) {
    const activeLevels = interactiveLevels.filter(level => level !== 'none')
    bumpLabel =
      activeLevels.length > 0 && activeLevels.length === participants.length && new Set(activeLevels).size === 1
        ? activeLevels[0]
        : activeLevels.length > 0
          ? '逐模块'
          : undefined
    participants.forEach((project, index) => {
      const level = interactiveLevels?.[index] ?? 'none'
      if (level === 'none') {
        return
      }
      const module = moduleOf(project)
      const from = releases[module] as string
      const to = bumpVersion(from, level)
      effectiveReleases[module] = to
      bumps.push({ projectId: project.qualifiedId, module, from, to })
    })
  }
  const moduleVersion = (project: Project): string => effectiveReleases[moduleOf(project)] as string
  const bumpedIds = new Set(bumps.map(item => item.projectId))

  // ---------------- 发布集判定 ----------------
  // 逐模块升版后：被升版的模块一定进入发布集；其余仍按版本 diff（从未发布过也算）。
  // 统一 `--bump` 时全部参与模块都被升版 → 仍是全量发布（与原语义一致）。
  let targets: Project[]
  if (options.projects.length > 0) {
    targets = ordered
  } else if (mode === 'dev') {
    targets = ordered
  } else if (options.force) {
    targets = ordered
  } else {
    const previous = readReleaseState(workspace, mode)?.versions ?? {}
    targets = ordered.filter(project => bumpedIds.has(project.qualifiedId) || previous[project.qualifiedId] !== moduleVersion(project))
  }

  if (targets.length === 0) {
    if (!context.json) {
      context.logger.info('snapshot: 无模块需要发布（根 releases 版本较上次发布无变化）；可用 --force 全量发布')
    }
    return {
      ok: true,
      exitCode: 0,
      data: {
        dryRun: options.dryRun,
        strategy: 'snapshot',
        mode,
        layout,
        releaseRoot,
        status: 'noop',
        targets: [],
        projects: [],
        failures: [],
      },
    }
  }

  const versionDirFor = (project: Project): string | undefined =>
    layout === 'versioned' ? (mode === 'dev' ? 'dev' : moduleVersion(project)) : undefined

  // release.artifacts[].to 模板上下文：flat 正式发布可解析 {version}；versioned 自动追加 <version>/，模板不传 version
  const artifactTemplateContext = (project: Project, releaseId: string): ArtifactTemplateContext => ({
    project: project.id,
    repo: project.repoId,
    module: moduleOf(project),
    mode,
    strategy: 'snapshot',
    releaseId,
    ...(layout === 'versioned' ? {} : { version: moduleVersion(project) }),
  })

  // ---------------- dry-run ----------------
  if (options.dryRun) {
    const previewReleaseId = makeReleaseId(new Date())
    const bumpByProject = new Map(bumps.map(item => [item.projectId, item]))
    const plan = targets.map(project => {
      const bump = bumpByProject.get(project.qualifiedId)
      const templateContext = artifactTemplateContext(project, previewReleaseId)
      return {
        projectId: project.qualifiedId,
        module: moduleOf(project),
        version: moduleVersion(project),
        previousVersion: bump?.from ?? moduleVersion(project),
        bumped: Boolean(bump),
        versionDir: versionDirFor(project) ?? null,
        build: options.skipBuild ? '(skip-build)' : (resolveCommand(project, 'build', mode) ?? '(未配置)'),
        artifacts: (project.release.artifacts ?? []).map(rule => {
          const to = renderArtifactTarget(rule.to ?? '', templateContext)
          return {
            from: resolveSnapshotFrom(rule.from, mode),
            to,
            target: path.join(releaseRoot, to, versionDirFor(project) ?? ''),
          }
        }),
      }
    })
    if (!context.json) {
      context.logger.info(
        `snapshot 发布计划（mode=${mode}，layout=${layout}，dry-run：不构建、不归档、不写状态${bumps.length > 0 ? '、不写版本文件' : ''}）`,
      )
      if (bumps.length > 0) {
        context.logger.info(`  版本升级（${bumpLabel ?? '逐模块'}，仅预览，dry-run 不写 package.json）：${bumps.map(item => `${item.module} ${item.from} → ${item.to}`).join('、')}`)
      }
      for (const item of plan) {
        context.logger.info(`  ${item.projectId}（module=${item.module} ${item.previousVersion}${item.bumped ? ` → ${item.version}` : ''}，目录 ${item.versionDir ?? 'flat'}）`)
        context.logger.info(`      构建: ${item.build}`)
        for (const artifact of item.artifacts) {
          context.logger.info(`      归档: ${artifact.from} -> ${toPosix(path.relative(workspace.root, artifact.target))}`)
        }
      }
      if (!fs.existsSync(releaseRoot)) {
        context.logger.info(`  （outDir ${toPosix(path.relative(workspace.root, releaseRoot))} 尚不存在）`)
      }
    }
    return {
      ok: true,
      exitCode: 0,
      data: { dryRun: true, strategy: 'snapshot', mode, layout, releaseRoot, status: 'planned', bumps, targets: plan },
    }
  }

  // ---------------- 清空确认（非空 outDir 必须 --yes；TTY 交互下可 y/N 确认） ----------------
  if (hasClearableEntries(releaseRoot, preservePackRel) && !options.yes) {
    if (!canPrompt(context, { noPrompt: options.noPrompt })) {
      throw new UsageError(
        `snapshot 发布每次都会清空并重建 ${releaseRoot}${preservePackRel ? `（仅打包目录 ${toPosix(preservePackRel)}/ 保留）` : ''}；请加 --yes（或 -y）确认，或先用 --dry-run 查看计划`,
      )
    }
    const confirmed = await askConfirm({
      message: `snapshot 发布将清空并重建 ${releaseRoot}（其中未声明的手工文件也会被删除且不备份${preservePackRel ? `；仅打包目录 ${toPosix(preservePackRel)}/ 会保留` : ''}）；确认继续？`,
      io: session?.get(),
    })
    if (!confirmed) {
      return cancelledRelease(context, '已取消发布：未修改任何文件')
    }
  }

  // ---------------- 仓库状态（脏仓检查 + manifest） ----------------
  const repos = uniqueRepos(participants)
  const repoStates = new Map<string, RepoState>()
  for (const repo of repos) {
    repoStates.set(repo.id, readRepoState(repo.absPath))
  }

  const failures: ManifestFailure[] = []
  const succeeded: ManifestProject[] = []
  const publishedVersions: Record<string, string> = {}
  const failedIds = new Set<string>()
  const dirtyBlocked = new Set<string>()
  // 每个工程实际写入的产物根（afterRelease 钩子后重扫用）
  const artifactRoots = new Map<string, ArtifactScanRoot[]>()

  if (mode !== 'dev' && !options.allowDirty) {
    for (const project of targets) {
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

  // ---------------- 版本写入（bump；脏仓被拦截的工程不写） ----------------
  if (bumps.length > 0) {
    const applicable = new Set(participants.filter(project => !dirtyBlocked.has(project.qualifiedId)).map(project => project.qualifiedId))
    const updates = bumps.filter(item => applicable.has(item.projectId))
    if (updates.length > 0) {
      writeRootReleases(workspace, updates)
      if (!context.json) {
        context.logger.info(
          `root package.json releases 已升级（${bumpLabel ?? '逐模块'}；不自动 commit）：${updates.map(item => `${item.module} ${item.from} → ${item.to}`).join('、')}`,
        )
      }
    }
    for (const item of bumps) {
      if (dirtyBlocked.has(item.projectId)) {
        context.logger.warn(`bump 跳过 ${item.projectId}：仓库为脏`)
      }
    }
  }

  // ---------------- 构建 + 归档（清空重建） ----------------
  ensureDir(path.dirname(releaseRoot))
  ensureDir(path.join(workspace.root, '.orkit'))
  const releaseLock = acquireLock(statePath(workspace, 'locks', 'release.lock'))
  const createdAt = new Date()
  const releaseId = makeReleaseId(createdAt)
  const manifestPath = path.join(releaseRoot, 'manifest.json')
  const releaseInfoPath = path.join(releaseRoot, 'release-info.json')

  try {
    clearReleaseRoot(releaseRoot, preservePackRel)

    for (const project of targets) {
      if (dirtyBlocked.has(project.qualifiedId)) {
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

      const module = moduleOf(project)
      const version = moduleVersion(project)
      const versionDir = versionDirFor(project)

      // 构建（在仓库根执行；命令来自 tasks.build[mode]）
      if (!options.skipBuild) {
        const command = resolveCommand(project, 'build', mode)
        if (!command) {
          failures.push({ id: project.qualifiedId, code: 'BUILD_FAILED', message: `没有可用的 build 命令（mode=${mode}）` })
          failedIds.add(project.qualifiedId)
          if (options.failFast) break
          continue
        }
        try {
          const record = await runTask(workspace, project, 'build', mode, {
            logger: context.logger,
            quiet: context.quiet,
            profile: context.profile,
            cwd: project.repoPath,
          })
          if (record.status !== 'succeeded') {
            failures.push({
              id: project.qualifiedId,
              code: 'BUILD_FAILED',
              message: `构建失败，退出码 ${record.exitCode ?? 'null'}`,
            })
            failedIds.add(project.qualifiedId)
            if (options.failFast) break
            continue
          }
        } catch (error) {
          failures.push({ id: project.qualifiedId, code: 'BUILD_FAILED', message: (error as Error).message })
          failedIds.add(project.qualifiedId)
          if (options.failFast) break
          continue
        }
      }

      // 归档（缺产物/拷贝失败只影响该模块）
      try {
        const projectArtifacts: ManifestArtifact[] = []
        let currentLink: string | undefined
        for (const rule of project.release.artifacts ?? []) {
          const fromSpec = resolveSnapshotFrom(rule.from, mode)
          const source = resolveSnapshotSource(project.repoPath, fromSpec, rule.exclude ?? [])
          const to = renderArtifactTarget(rule.to ?? '', artifactTemplateContext(project, releaseId))
          const copied = copySnapshotArtifact(source, releaseRoot, to, versionDir)
          const roots = artifactRoots.get(project.qualifiedId) ?? []
          roots.push(artifactScanRootForCopied(copied.dest, releaseRoot))
          artifactRoots.set(project.qualifiedId, roots)
          if (!currentLink && copied.linkPath) {
            currentLink = toPosix(path.relative(releaseRoot, copied.linkPath))
          }
          for (const absolute of copied.files) {
            projectArtifacts.push({
              path: toPosix(path.relative(releaseRoot, absolute)),
              size: fs.statSync(absolute).size,
              sha256: sha256File(absolute),
            })
          }
          context.logger.detail(`${project.qualifiedId}: ${fromSpec} -> ${toPosix(path.relative(releaseRoot, copied.dest))}`)
        }
        projectArtifacts.sort((a, b) => a.path.localeCompare(b.path))
        succeeded.push({
          id: project.qualifiedId,
          version,
          dir: project.root,
          current: layout === 'versioned' ? currentLink : undefined,
          artifacts: projectArtifacts,
        })
        publishedVersions[project.qualifiedId] = version
        context.logger.info(
          `${project.qualifiedId}（${module} ${version}）归档完成：${projectArtifacts.length} 个文件`,
        )
      } catch (error) {
        const message = (error as Error).message
        failures.push({
          id: project.qualifiedId,
          code: message.startsWith('产物') ? 'OUTPUT_MISSING' : 'ARCHIVE_FAILED',
          message,
        })
        failedIds.add(project.qualifiedId)
        if (options.failFast) break
      }
    }

    // ---------------- 产物钩子（afterRelease）：产物落盘后、manifest 写入前 ----------------
    const afterReleaseHook = workspace.releaseDefaults.hooks.afterRelease
    if (afterReleaseHook && succeeded.length > 0) {
      const statusBeforeHook: ReleaseManifest['status'] =
        failures.length === 0 ? 'success' : succeeded.length > 0 ? 'partial' : 'failed'
      const hookContext = buildReleaseHookContext({
        kind: 'release',
        workspaceRoot: workspace.root,
        dir: releaseRoot,
        releaseId,
        mode,
        strategy: 'snapshot',
        layout,
        status: statusBeforeHook,
        manifestPath,
        releaseInfoPath,
        projects: succeeded,
        log: message => context.logger.info(message),
      })
      const hookError = await invokeReleaseHook(afterReleaseHook, hookContext)
      // 钩子可能改名/增删产物根内的文件：重扫并更新 manifest 的 path/size/sha256
      let rescanError: string | undefined
      try {
        for (const project of succeeded) {
          const roots = artifactRoots.get(project.id)
          if (roots && roots.length > 0) {
            project.artifacts = rescanArtifactRoots(releaseRoot, roots)
          }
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
      strategy: 'snapshot',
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

    // release-info.json：micro-devkit 兼容字段（releasedAt/mode/versioned/modules）
    const releaseInfo = {
      schemaVersion: 1,
      releasedAt: toLocalDateTimeString(createdAt),
      mode,
      versioned: layout === 'versioned',
      modules: Object.fromEntries(targets.map(project => [moduleOf(project), effectiveReleases[moduleOf(project)] ?? null])),
    }
    atomicWriteJson(releaseInfoPath, releaseInfo)
    atomicWriteJson(manifestPath, manifest)

    // 非 dev：history + 发布状态
    if (mode !== 'dev') {
      atomicWriteJson(path.join(releaseRoot, 'history', `${releaseId}.json`), manifest)
      const previous = readReleaseState(workspace, mode)
      writeReleaseState(workspace, mode, {
        schemaVersion: 1,
        updatedAt: toLocalDateTimeString(),
        versions: { ...(previous?.versions ?? {}), ...publishedVersions },
        releaseId,
      })
    }

    const data = {
      releaseId,
      strategy: 'snapshot',
      mode,
      layout,
      status,
      releaseRoot,
      manifestPath,
      releaseInfoPath,
      projects: succeeded,
      failures,
      dryRun: false,
      ...(bumps.length > 0 ? { bumps } : {}),
    }

    if (!context.json) {
      context.logger.success(`snapshot release 完成: ${succeeded.length} 成功 / ${failures.length} 失败（${status}）`)
      context.logger.info(`manifest: ${manifestPath}`)
      context.logger.info(`release-info: ${releaseInfoPath}`)
      if (mode === 'dev') {
        context.logger.info('dev 产物已写入共享 outDir（版本目录 dev）；正式发布请再执行一次 prod 模式（--yes）刷新 current 与状态')
      }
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
    releaseLock()
  }
}

// ---------------------------------------------------------------------------
// 根版本源
// ---------------------------------------------------------------------------

function readRootReleases(workspace: Workspace): Record<string, unknown> {
  const file = path.join(workspace.root, 'package.json')
  if (!fs.existsSync(file)) {
    throw new ConfigError('snapshot 发布需要根 package.json', [
      { path: 'package.json', code: 'VERSION_MISSING', message: '工作区根缺少 package.json（需 releases 字段）' },
    ])
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new ConfigError('根 package.json 解析失败', [
      { path: 'package.json', code: 'VERSION_SOURCE', message: (error as Error).message },
    ])
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConfigError('根 package.json 必须是对象', [
      { path: 'package.json', code: 'VERSION_SOURCE', message: '根 package.json 内容不是对象' },
    ])
  }
  const releases = (parsed as Record<string, unknown>).releases
  if (!releases || typeof releases !== 'object' || Array.isArray(releases)) {
    throw new ConfigError('根 package.json 缺少 releases 字段', [
      {
        path: 'package.json.releases',
        code: 'VERSION_MISSING',
        message: 'snapshot 策略需要根 package.json 的 releases 对象（模块名 → 版本）',
      },
    ])
  }
  return releases as Record<string, unknown>
}

// ---------------------------------------------------------------------------
// 仓库 / 辅助
// ---------------------------------------------------------------------------

function uniqueRepos(projects: Project[]): Array<{ id: string; absPath: string }> {
  const byId = new Map<string, { id: string; absPath: string }>()
  for (const project of projects) {
    if (!byId.has(project.repoId)) {
      byId.set(project.repoId, { id: project.repoId, absPath: project.repoPath })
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

function writeRootReleases(
  workspace: Workspace,
  updates: Array<{ module: string; from: string; to: string }>,
): void {
  const file = path.join(workspace.root, 'package.json')
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  const existing =
    raw.releases && typeof raw.releases === 'object' && !Array.isArray(raw.releases)
      ? (raw.releases as Record<string, unknown>)
      : {}
  const next = { ...existing }
  for (const update of updates) {
    next[update.module] = update.to
  }
  raw.releases = next
  atomicWriteJson(file, raw)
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

// ---------------------------------------------------------------------------
// 清空发布根（保留仅打包目录）
// ---------------------------------------------------------------------------

/**
 * releaseRoot 中是否存在会被清空的内容（preserveRel 指向的仅打包目录除外）；用于决定是否需要 --yes 确认。
 */
function hasClearableEntries(releaseRoot: string, preserveRel?: string): boolean {
  if (!fs.existsSync(releaseRoot)) {
    return false
  }
  if (!preserveRel) {
    return fs.readdirSync(releaseRoot).length > 0
  }
  const segments = preserveRel.split(path.sep).filter(Boolean)
  if (segments.length === 0) {
    return fs.readdirSync(releaseRoot).length > 0
  }
  // 递归比较：preserveRel 可能嵌套在正式产物目录之下（如自定义 packOutDir=release/web/packs），
  // 只有整棵保留子树之外都没有内容时才算“无可清空内容”。
  const walk = (dir: string, depth: number): boolean => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.name === segments[depth]) {
        if (depth === segments.length - 1) {
          continue
        }
        if (entry.isDirectory()) {
          if (walk(full, depth + 1)) {
            return true
          }
          continue
        }
        return true
      }
      return true
    }
    return false
  }
  return walk(releaseRoot, 0)
}

/**
 * 清空 releaseRoot 并重建；`preserveRel` 指向的目录子树（相对 releaseRoot，默认 `packages`）保留。
 * 用于 snapshot 正式发布：正式产物每次清空重建，但共用 `release/` 的仅打包产物（--pack-only）不能被误删。
 */
export function clearReleaseRoot(releaseRoot: string, preserveRel?: string): void {
  if (!preserveRel) {
    fs.rmSync(releaseRoot, { recursive: true, force: true })
    ensureDir(releaseRoot)
    return
  }
  ensureDir(releaseRoot)
  const segments = preserveRel.split(path.sep).filter(Boolean)
  const clearExcept = (dir: string, depth: number): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.name === segments[depth]) {
        if (depth === segments.length - 1) {
          continue
        }
        if (entry.isDirectory()) {
          clearExcept(full, depth + 1)
          continue
        }
      }
      fs.rmSync(full, { recursive: true, force: true })
    }
  }
  clearExcept(releaseRoot, 0)
}
