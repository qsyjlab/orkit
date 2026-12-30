/**
 * 仅打包（pack-only，`release --pack-only` / 交互菜单「仅打包」）：
 *
 * 与 `release` 的区别——**完全不涉及版本号与发布状态**：
 * - 不读取、不校验、不要求任何版本（不读 release.version/versions.json/根 releases）；
 * - 不写版本文件（package.json / releases / versions.json 均不改）、不 bump；
 * - 不写 `.orkit/state/release-state-*`、不写 history、不写 release-info.json，不更新任何 `current` 软链；
 * - 不做脏仓检查（可打包 WIP）；
 * - 产物落到发布根下的仅打包子目录（默认 `<release.packOutDir>/<releaseId>/`，packOutDir 默认 `<release.outDir>/packages`，即 `release/packages/<releaseId>/`；`<releaseId>` = YYYYMMDD-HHmmss-hex4；可用 `--pack-dir <dir>` 指定；不触碰正式发布产物/current/状态），
 *   按策略取产物：project → `stageOutputs` 到 `<packDir>/<project.id>/`；snapshot → 按 `release.artifacts` 以 flat 方式平铺到 `<packDir>/<to>`（无版本目录/current）；
 * - 仍执行构建（`--skip-build` 可跳过）与依赖拓扑/失败语义；写 `<packDir>/manifest.json`（`packOnly: true`，含每个产物 sha256/size）供追溯。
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
import { atomicWriteJson, ensureDir, stageOutputs, toPosix } from './fs-utils.ts'
import { buildLayers } from './graph.ts'
import { sha256File } from './hash.ts'
import { artifactScanRootForCopied, buildReleaseHookContext, invokeReleaseHook, rescanArtifactRoots } from './release-hooks.ts'
import type { ArtifactScanRoot } from './release-hooks.ts'
import { copySnapshotArtifact, relativeToRoot, resolveSnapshotFrom, resolveSnapshotSource } from './snapshot-artifacts.ts'
import { resolveCommand, runTask } from './tasks.ts'
import type { CommandContext, CommandResult } from './context.ts'
import type { ManifestArtifact, ManifestFailure, Project, Workspace } from './types.ts'

export interface PackOnlyOptions {
  /** project | snapshot；决定产物来源与构建 cwd（snapshot 在仓库根构建） */
  strategy: 'project' | 'snapshot'
  /** 模式（决定 tasks.build[mode] 与 artifacts 的 from 取值）；不影响版本目录（仅打包无版本目录） */
  mode: string
  /** 显式发布集；默认全部 release.enabled 工程 */
  projects: string[]
  dryRun: boolean
  skipBuild: boolean
  failFast: boolean
  /** 打包目录（相对工作区根，或绝对路径）；默认 <release.packOutDir>/<releaseId>（packOutDir 默认 <release.outDir>/packages） */
  packDir?: string
  /** 打包目录已存在且非空时确认清空 */
  yes: boolean
}

interface RepoState {
  commit: string | null
  branch: string | null
  dirty: boolean
}

interface PackProject {
  id: string
  dir: string
  artifacts: ManifestArtifact[]
}

export async function runPackOnly(
  workspace: Workspace,
  context: CommandContext,
  options: PackOnlyOptions,
): Promise<CommandResult> {
  const mode = options.mode
  const strategy = options.strategy

  // ---------------- 发布集 ----------------
  const selected = selectProjects(workspace, options.projects)
  const participants = selected.filter(project => project.release.enabled)
  if (options.projects.length > 0) {
    const disabled = selected.filter(project => !project.release.enabled)
    if (disabled.length > 0) {
      throw new ConfigError('打包集包含未启用的工程', [
        { path: '--project', code: 'RELEASE_DISABLED', message: disabled.map(project => project.qualifiedId).join(', ') },
      ])
    }
  }
  if (participants.length === 0) {
    throw new ConfigError('没有参与打包的工程（release.enabled）', [])
  }
  if (strategy === 'snapshot') {
    const missing = participants.filter(project => (project.release.artifacts ?? []).length === 0)
    if (missing.length > 0) {
      throw new ConfigError(
        'snapshot 仅打包需要归档规则',
        missing.map(project => ({
          path: `projects.${project.qualifiedId}.release.artifacts`,
          code: 'SNAPSHOT_ARTIFACTS_MISSING',
          message: 'snapshot 策略要求声明 release.artifacts（至少一条 { from, to }）',
        })),
      )
    }
  }

  const createdAt = new Date()
  const releaseId = makeReleaseId(createdAt)
  // 默认：<release.packOutDir>/<releaseId>（packOutDir 默认 <outDir>/packages，如 release/packages/<releaseId>）；--pack-dir 可整体覆盖
  const packDir = options.packDir
    ? path.resolve(workspace.root, options.packDir)
    : path.join(path.resolve(workspace.root, workspace.releaseDefaults.packOutDir), releaseId)
  const outDir = path.resolve(workspace.root, workspace.releaseDefaults.outDir)
  const devOutDir = path.resolve(workspace.root, workspace.releaseDefaults.devOutDir)
  if (packDir === workspace.root || packDir === outDir || packDir === devOutDir) {
    throw new UsageError(`打包目录不能是工作区根或发布归档目录（outDir/devOutDir）：${packDir}`)
  }

  // release.artifacts[].to 模板上下文（仅打包不解析版本；使用 {version} 的模板在下面提前报错）
  const artifactTemplateContext = (project: Project): ArtifactTemplateContext => ({
    project: project.id,
    repo: project.repoId,
    module: project.release.module ?? project.id,
    mode,
    strategy,
    releaseId,
  })
  if (strategy === 'snapshot') {
    const versionTemplateErrors: Array<{ path: string; code: string; message: string }> = []
    for (const project of participants) {
      ;(project.release.artifacts ?? []).forEach((rule, index) => {
        if (rule.to && usesVersionPlaceholder(rule.to)) {
          versionTemplateErrors.push({
            path: `projects.${project.qualifiedId}.release.artifacts[${index}].to`,
            code: 'ARTIFACT_TEMPLATE',
            message: `仅打包不解析版本，to 模板不能使用 {version}：${rule.to}`,
          })
        }
      })
    }
    if (versionTemplateErrors.length > 0) {
      throw new ConfigError('仅打包的产物目标模板不能使用 {version}', versionTemplateErrors)
    }
  }

  const ordered = buildLayers(workspace, participants)
    .flat()
    .filter(project => participants.includes(project))

  // ---------------- dry-run ----------------
  if (options.dryRun) {
    const targets = ordered.map(project => {
      const templateContext = artifactTemplateContext(project)
      return {
        projectId: project.qualifiedId,
        build: options.skipBuild ? '(skip-build)' : (resolveCommand(project, 'build', mode) ?? '(未配置)'),
        artifacts:
          strategy === 'snapshot'
            ? (project.release.artifacts ?? []).map(rule => {
                const to = renderArtifactTarget(rule.to ?? '', templateContext)
                return { from: resolveSnapshotFrom(rule.from, mode), to, target: path.join(packDir, to) }
              })
            : project.outputs.map(output => ({ from: output.path, to: output.path, target: path.join(packDir, project.id) })),
      }
    })
    if (!context.json) {
      context.logger.info(
        `仅打包计划（strategy=${strategy}，mode=${mode}，dry-run：不构建、不写版本文件/发布状态、不改 current）`,
      )
      for (const item of targets) {
        context.logger.info(`  ${item.projectId}  构建: ${item.build}`)
        for (const artifact of item.artifacts) {
          context.logger.info(`      产物: ${artifact.from} -> ${artifact.target}`)
        }
      }
      context.logger.info(`  打包目录: ${packDir}`)
    }
    return {
      ok: true,
      exitCode: 0,
      data: { dryRun: true, packOnly: true, strategy, mode, releaseId, packDir, status: 'planned', targets },
    }
  }

  // ---------------- 打包目录确认与清空 ----------------
  if (fs.existsSync(packDir) && fs.readdirSync(packDir).length > 0 && !options.yes) {
    throw new UsageError(
      `打包目录已存在且非空：${packDir}；仅打包会清空该目录，请更换 --pack-dir 或加 --yes 确认`,
    )
  }
  fs.rmSync(packDir, { recursive: true, force: true })
  ensureDir(packDir)

  // ---------------- 构建 + 落盘（不做脏仓检查、不碰版本/状态） ----------------
  const failures: ManifestFailure[] = []
  const succeeded: PackProject[] = []
  const failedIds = new Set<string>()
  // 每个工程实际写入的产物根（afterPack 钩子后重扫用）
  const artifactRoots = new Map<string, ArtifactScanRoot[]>()

  for (const project of ordered) {
    if (project.dependsOn.some(dependencyId => failedIds.has(dependencyId))) {
      failures.push({ id: project.qualifiedId, code: 'DEPENDENCY_FAILED', message: '构建依赖失败，跳过打包' })
      failedIds.add(project.qualifiedId)
      continue
    }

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
          // snapshot 与正式发布一致：在仓库根执行根脚本；project 使用任务/工程默认 cwd
          cwd: strategy === 'snapshot' ? project.repoPath : undefined,
        })
        if (record.status !== 'succeeded') {
          failures.push({ id: project.qualifiedId, code: 'BUILD_FAILED', message: `构建失败，退出码 ${record.exitCode ?? 'null'}` })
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

    try {
      const projectArtifacts: ManifestArtifact[] = []
      if (strategy === 'snapshot') {
        for (const rule of project.release.artifacts ?? []) {
          const fromSpec = resolveSnapshotFrom(rule.from, mode)
          const source = resolveSnapshotSource(project.repoPath, fromSpec, rule.exclude ?? [])
          const to = renderArtifactTarget(rule.to ?? '', artifactTemplateContext(project))
          const copied = copySnapshotArtifact(source, packDir, to, undefined)
          const roots = artifactRoots.get(project.qualifiedId) ?? []
          roots.push(artifactScanRootForCopied(copied.dest, packDir))
          artifactRoots.set(project.qualifiedId, roots)
          for (const absolute of copied.files) {
            projectArtifacts.push({
              path: relativeToRoot(packDir, absolute),
              size: fs.statSync(absolute).size,
              sha256: sha256File(absolute),
            })
          }
          context.logger.detail(`${project.qualifiedId}: ${fromSpec} -> ${toPosix(path.relative(workspace.root, copied.dest))}`)
        }
        projectArtifacts.sort((a, b) => a.path.localeCompare(b.path))
      } else {
        const targetDir = path.join(packDir, project.id)
        ensureDir(path.dirname(targetDir))
        fs.rmSync(targetDir, { recursive: true, force: true })
        const artifacts = stageOutputs(project.absRoot, project.outputs, mode, targetDir)
        artifactRoots.set(project.qualifiedId, [{ root: targetDir }])
        for (const artifact of artifacts) {
          projectArtifacts.push({
            path: `${project.id}/${artifact.path}`,
            size: artifact.size,
            sha256: artifact.sha256,
          })
        }
        projectArtifacts.sort((a, b) => a.path.localeCompare(b.path))
      }
      succeeded.push({ id: project.qualifiedId, dir: project.root, artifacts: projectArtifacts })
      context.logger.info(`${project.qualifiedId} 打包完成：${projectArtifacts.length} 个文件`)
    } catch (error) {
      const message = (error as Error).message
      failures.push({
        id: project.qualifiedId,
        code: message.includes('产物') ? 'OUTPUT_MISSING' : 'ARCHIVE_FAILED',
        message,
      })
      failedIds.add(project.qualifiedId)
      if (options.failFast) break
    }
  }

  // ---------------- 产物钩子（afterPack）：产物落盘后、manifest 写入前 ----------------
  const manifestPath = path.join(packDir, 'manifest.json')
  const afterPackHook = workspace.releaseDefaults.hooks.afterPack
  if (afterPackHook && succeeded.length > 0) {
    const statusBeforeHook: 'success' | 'partial' | 'failed' =
      failures.length === 0 ? 'success' : succeeded.length > 0 ? 'partial' : 'failed'
    const hookContext = buildReleaseHookContext({
      kind: 'pack',
      workspaceRoot: workspace.root,
      dir: packDir,
      releaseId,
      mode,
      strategy,
      layout: 'flat',
      status: statusBeforeHook,
      manifestPath,
      projects: succeeded,
      log: message => context.logger.info(message),
    })
    const hookError = await invokeReleaseHook(afterPackHook, hookContext)
    // 钩子可能改名/增删产物根内的文件：重扫并更新 manifest 的 path/size/sha256
    let rescanError: string | undefined
    try {
      for (const project of succeeded) {
        const roots = artifactRoots.get(project.id)
        if (roots && roots.length > 0) {
          project.artifacts = rescanArtifactRoots(packDir, roots)
        }
      }
    } catch (error) {
      rescanError = error instanceof Error ? error.message : String(error)
    }
    const hookFailure = hookError ?? (rescanError ? `重扫产物失败: ${rescanError}` : undefined)
    if (hookFailure) {
      failures.push({ id: 'release.hooks.afterPack', code: 'HOOK_FAILED', message: hookFailure })
      context.logger.error(`afterPack 钩子失败: ${hookFailure}`)
    }
  }

  const status = failures.length === 0 ? 'success' : succeeded.length > 0 ? 'partial' : 'failed'
  const manifest = {
    schemaVersion: 1,
    packOnly: true,
    releaseId,
    strategy,
    mode,
    createdAt: toLocalDateTimeString(createdAt),
    status,
    configHash: `sha256:${workspace.configHash}`,
    repos: Object.fromEntries(
      uniqueRepos(participants).map(repo => {
        const state = readRepoState(repo.absPath)
        return [repo.id, { commit: state.commit, branch: state.branch, dirty: state.dirty }]
      }),
    ),
    projects: succeeded,
    failures,
    toolchain: { node: process.version },
  }
  atomicWriteJson(manifestPath, manifest)

  const data = {
    dryRun: false,
    packOnly: true,
    releaseId,
    strategy,
    mode,
    status,
    packDir,
    manifestPath,
    projects: succeeded,
    failures,
  }

  if (!context.json) {
    if (failures.length > 0) {
      for (const failure of failures) {
        context.logger.error(`${failure.id}: ${failure.code} ${failure.message}`)
      }
    }
    context.logger.success(`仅打包完成: ${succeeded.length} 成功 / ${failures.length} 失败（${status}）`)
    context.logger.info(`打包目录: ${packDir}`)
    context.logger.info(`manifest: ${manifestPath}`)
    context.logger.info('仅打包：未改版本文件、未更新 current 软链、未写发布状态（release-state/history）')
  }

  return {
    ok: failures.length === 0,
    exitCode: failures.length === 0 ? 0 : 1,
    data,
    error:
      failures.length === 0
        ? undefined
        : { code: 'RELEASE_FAILED', message: `${failures.length} 个工程打包失败`, details: failures },
  }
}

// ---------------------------------------------------------------------------
// 仓库 / 辅助（与本模块职责一致的最小实现）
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
