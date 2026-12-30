/**
 * snapshot 策略的产物解析与拷贝（对齐 micro-devkit artifacts 语义）：
 * - `from`：相对仓库根；字符串可含 `{mode}`，或按模式对象 `{ prod, dev?, [mode]? }`（缺失 mode 回退 prod）；
 * - 含 `*` 仅支持基名通配（如 `client-sdk-*.jar`），命中多个时按文件名子串 `exclude` 排除后取字典序最大；
 * - 无 `*` 时文件/目录必须存在，目录整体递归拷贝（exclude 不作用于目录内容）；
 * - `to`（相对发布根/打包根）：versioned 时落 `<to>/<version>/…` + `<to>/current -> <version>`；未给 version（flat / 仅打包）直接落 `<to>`。
 *
 * snapshot-release（版本化发布）与 pack-release（仅打包）共用本模块。
 */
import fs from 'node:fs'
import path from 'node:path'

import { ensureDir, toPosix, walkFiles } from './fs-utils.ts'
import type { SnapshotArtifactSource } from './types.ts'

/** 解析 from：字符串（替换 {mode}）或按 mode 取值的对象（缺失的 mode 回退 prod）。 */
export function resolveSnapshotFrom(from: SnapshotArtifactSource, mode: string): string {
  if (typeof from === 'string') {
    return from.replaceAll('{mode}', mode)
  }
  return from[mode] ?? from.prod
}

export interface SnapshotSource {
  /** 绝对路径 */
  abs: string
  /** 是否目录 */
  isDir: boolean
}

/**
 * 解析产物源（相对仓库根）：
 * - 无 `*`：目录或文件，必须存在；
 * - 含 `*`：仅支持基名通配（如 `client-sdk-*.jar`），命中多个时取字典序最大者，`exclude` 按子串排除文件名。
 */
export function resolveSnapshotSource(repoRoot: string, from: string, exclude: string[] = []): SnapshotSource {
  if (!from.includes('*')) {
    const abs = path.resolve(repoRoot, from)
    const stat = fs.statSync(abs, { throwIfNoEntry: false })
    if (!stat) {
      throw new Error(`产物不存在: ${from}`)
    }
    return { abs, isDir: stat.isDirectory() }
  }
  const dir = path.dirname(from)
  const pattern = path.basename(from)
  const regex = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*/g, '.*')}$`)
  let entries: string[]
  try {
    entries = fs.readdirSync(path.resolve(repoRoot, dir))
  } catch {
    throw new Error(`产物不存在: ${from}`)
  }
  const hit = entries
    .filter(entry => regex.test(entry))
    .filter(entry => !exclude.some(substring => entry.includes(substring)))
    .sort()
    .pop()
  if (!hit) {
    throw new Error(`产物不存在: ${from}`)
  }
  const abs = path.resolve(repoRoot, dir, hit)
  return { abs, isDir: fs.statSync(abs).isDirectory() }
}

export interface CopiedArtifact {
  /** 实际落盘路径（绝对） */
  dest: string
  /** 本次拷贝落盘的文件绝对路径列表 */
  files: string[]
  /** current 软链绝对路径（仅 versioned 布局） */
  linkPath?: string
}

/**
 * 拷贝产物到发布根（或打包根）：
 * - versioned（传入 version）：`<to>/<version>/...` + `<to>/current -> <version>`（文件型 to 为 `<to目录>/<version>/<文件名>` + `<to目录>/current`）；
 * - flat / 仅打包（不传 version）：`<to>` 直接落盘（无版本目录/current）。
 */
export function copySnapshotArtifact(
  source: SnapshotSource,
  releaseRoot: string,
  to: string,
  version?: string,
): CopiedArtifact {
  const toBase = path.resolve(releaseRoot, to)
  const toIsDir = to.endsWith('/') || path.extname(to) === ''
  let dest: string
  if (version) {
    dest = !toIsDir
      ? path.join(path.dirname(toBase), version, path.basename(toBase))
      : source.isDir
        ? path.join(toBase, version)
        : path.join(toBase, version, path.basename(source.abs))
  } else {
    dest = !source.isDir && toIsDir ? path.join(toBase, path.basename(source.abs)) : toBase
  }
  ensureDir(path.dirname(dest))
  fs.cpSync(source.abs, dest, { recursive: true })

  let linkPath: string | undefined
  if (version) {
    linkPath = path.join(toIsDir ? toBase : path.dirname(toBase), 'current')
    fs.rmSync(linkPath, { recursive: true, force: true })
    fs.symlinkSync(version, linkPath)
  }

  const files = fs.statSync(dest).isDirectory() ? walkFiles(dest) : [dest]
  return { dest, files, linkPath }
}

/** 供调用方将绝对路径转成发布根/打包根相对路径（posix）。 */
export function relativeToRoot(root: string, abs: string): string {
  return toPosix(path.relative(root, abs))
}
