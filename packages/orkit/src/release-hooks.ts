/**
 * 发布/打包产物钩子：`release.hooks.afterPack`（仅打包）与 `release.hooks.afterRelease`（正式发布）。
 *
 * 语义：
 * - 在产物拷贝/构建完成之后、manifest 写入之前调用（snapshot / project 两策略通用）；
 * - 钩子可对各工程产物根目录内的文件做任意操作（改名、增删、压缩、补文件等）；钩子返回后
 *   orkit 重扫这些产物根目录，重新计算 manifest 的 path / size / sha256（project 策略同时重写 SHA256SUMS）；
 * - 钩子抛错不静默：追加 `release.hooks.<name>` 的 `HOOK_FAILED` 失败记录，命令退出 1；
 *   manifest 仍按磁盘实际内容写出（status 为 partial/failed）；
 * - 不修改 orkit 管理的版本目录名 / `current` 软链 / `manifest.json` 等元数据（这些在钩子之后写入或已建立）；
 *   在产物根之外新增的文件不会进入 manifest；
 * - 仅打包/发布有成功产物时调用；`--dry-run` 不调用。
 */
import fs from 'node:fs'
import path from 'node:path'

import { toPosix, walkFiles } from './fs-utils.ts'
import { sha256File } from './hash.ts'
import type {
  ManifestArtifact,
  ReleaseHook,
  ReleaseHookArtifact,
  ReleaseHookContext,
  ReleaseHookProject,
} from './types.ts'

export interface ArtifactScanRoot {
  /** 绝对路径（目录，或 exactFile 时的文件路径）。 */
  root: string
  /** file 型产物直接落在产物根时只检查该文件，避免整根重扫。 */
  exactFile?: boolean
}

/** 根据一次 copySnapshotArtifact 的落点，得到需要重扫的产物根。 */
export function artifactScanRootForCopied(dest: string, artifactRoot: string): ArtifactScanRoot {
  const stat = fs.statSync(dest, { throwIfNoEntry: false })
  if (stat?.isDirectory()) {
    return { root: dest }
  }
  const parent = path.dirname(dest)
  if (parent === artifactRoot) {
    return { root: dest, exactFile: true }
  }
  return { root: parent }
}

/** 重扫产物根，返回相对 artifactRoot 的 ManifestArtifact[]（去重、按 path 排序）。 */
export function rescanArtifactRoots(artifactRoot: string, roots: ArtifactScanRoot[]): ManifestArtifact[] {
  const seen = new Map<string, ManifestArtifact>()
  for (const item of roots) {
    let files: string[] = []
    if (item.exactFile) {
      if (fs.existsSync(item.root) && fs.statSync(item.root, { throwIfNoEntry: false })?.isFile()) {
        files = [item.root]
      }
    } else if (fs.existsSync(item.root)) {
      files = walkFiles(item.root)
    }
    for (const abs of files) {
      if (seen.has(abs)) {
        continue
      }
      const stat = fs.statSync(abs, { throwIfNoEntry: false })
      if (!stat?.isFile()) {
        continue
      }
      seen.set(abs, {
        path: toPosix(path.relative(artifactRoot, abs)),
        size: stat.size,
        sha256: sha256File(abs),
      })
    }
  }
  return [...seen.values()].sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * 重扫 project 策略的单个归档目录（versionDir 或 flat 的 <project>/），排除 SHA256SUMS。
 * 返回相对该目标的文件清单；目录不存在时返回 []。
 */
export function rescanProjectArchive(targetDir: string): ManifestArtifact[] {
  if (!fs.existsSync(targetDir)) {
    return []
  }
  return walkFiles(targetDir)
    .map(abs => ({ abs, rel: toPosix(path.relative(targetDir, abs)) }))
    .filter(item => item.rel !== 'SHA256SUMS')
    .map(item => {
      const stat = fs.statSync(item.abs)
      return { path: item.rel, size: stat.size, sha256: sha256File(item.abs) }
    })
    .sort((a, b) => a.path.localeCompare(b.path))
}

export interface HookContextInput {
  kind: 'pack' | 'release'
  workspaceRoot: string
  /** 产物根：仅打包为 packDir，正式发布为 releaseRoot / devOutDir / modeDir。 */
  dir: string
  releaseId: string
  mode: string
  strategy: 'project' | 'snapshot'
  layout: 'flat' | 'versioned'
  /** 执行钩子前的状态（成功产物与已有失败）。 */
  status: 'success' | 'partial' | 'failed'
  manifestPath: string
  releaseInfoPath?: string
  projects: Array<{ id: string; version?: string; dir: string; current?: string; artifacts: ManifestArtifact[] }>
  log: (message: string) => void
}

/** 组装钩子上下文（projects / artifacts 为执行钩子前的清单）。 */
export function buildReleaseHookContext(input: HookContextInput): ReleaseHookContext {
  const projects: ReleaseHookProject[] = input.projects.map(project => ({
    id: project.id,
    dir: project.dir,
    ...(project.version !== undefined ? { version: project.version } : {}),
    ...(project.current !== undefined ? { current: project.current } : {}),
  }))
  const artifacts: ReleaseHookArtifact[] = []
  for (const project of input.projects) {
    for (const artifact of project.artifacts) {
      artifacts.push({
        projectId: project.id,
        path: artifact.path,
        absolutePath: path.join(input.dir, artifact.path),
        size: artifact.size,
        sha256: artifact.sha256,
      })
    }
  }
  return {
    kind: input.kind,
    workspaceRoot: input.workspaceRoot,
    dir: input.dir,
    releaseId: input.releaseId,
    mode: input.mode,
    strategy: input.strategy,
    layout: input.layout,
    status: input.status,
    manifestPath: input.manifestPath,
    ...(input.releaseInfoPath !== undefined ? { releaseInfoPath: input.releaseInfoPath } : {}),
    projects,
    artifacts,
    log: input.log,
  }
}

/** 调用钩子；返回错误信息（成功返回 undefined）。 */
export async function invokeReleaseHook(hook: ReleaseHook | undefined, context: ReleaseHookContext): Promise<string | undefined> {
  if (!hook) {
    return undefined
  }
  try {
    await hook(context)
    return undefined
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}
