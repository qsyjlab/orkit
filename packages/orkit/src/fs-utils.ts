import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { OutputDecl } from './types.ts'

const DEFAULT_EXCLUDES = new Set(['node_modules', '.git'])

interface GlobOptions {
  cwd?: string
  exclude?: (entry: string) => boolean
}

type GlobSync = (pattern: string, options?: GlobOptions) => string[]

/**
 * Node 22.12 已提供 fs.globSync，但旧版 @types/node 尚未声明。
 * 这里做一次窄类型收口，避免全仓使用 any。
 */
export function globFiles(
  cwd: string,
  pattern: string,
  exclude?: (entry: string) => boolean,
): string[] {
  const globSync = (fs as unknown as { globSync?: GlobSync }).globSync
  if (!globSync) {
    throw new Error('当前 Node 不支持 fs.globSync，请升级到 Node >= 22.12')
  }
  return globSync(pattern, { cwd, exclude })
}

export interface ResolvedFile {
  /** 文件绝对路径。 */
  absPath: string
  /** 相对基准目录的 POSIX 路径；无默认。 */
  rel: string
}

export function toPosix(value: string): string {
  return value.split(path.sep).join('/')
}

export function hasGlob(value: string): boolean {
  return /[*?[\]{}]/.test(value)
}

export function globBase(pattern: string): string {
  const segments = pattern.split('/')
  const base: string[] = []
  for (const segment of segments) {
    if (hasGlob(segment)) {
      break
    }
    base.push(segment)
  }
  return base.length > 0 ? base.join('/') : '.'
}

export function walkFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkFiles(fullPath))
    } else if (entry.isFile()) {
      files.push(fullPath)
    } else if (entry.isSymbolicLink()) {
      const stat = fs.statSync(fullPath, { throwIfNoEntry: false })
      if (stat && stat.isFile()) {
        files.push(fullPath)
      }
    }
  }
  return files
}

/** 支持 `*`、`?`、`**` 与字符组；无 `/` 的模式只匹配 basename。 */
export function matchesGlob(relPath: string, pattern: string): boolean {
  const normalized = toPosix(relPath)
  const target = pattern.includes('/') ? normalized : path.posix.basename(normalized)
  const source = pattern.replace(/\\/g, '/')
  return globToRegExp(source).test(target)
}

function globToRegExp(pattern: string): RegExp {
  let result = '^'
  let index = 0
  while (index < pattern.length) {
    const char = pattern[index]
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        const next = pattern[index + 2]
        if (next === '/') {
          result += '(?:.*/)?'
          index += 3
          continue
        }
        result += '.*'
        index += 2
        continue
      }
      result += '[^/]*'
      index += 1
      continue
    }
    if (char === '?') {
      result += '[^/]'
      index += 1
      continue
    }
    if (char === '[') {
      const end = pattern.indexOf(']', index + 1)
      if (end > index + 1) {
        result += pattern.slice(index, end + 1)
        index = end + 1
        continue
      }
    }
    if ('\\^$+.|(){}'.includes(char)) {
      result += `\\${char}`
      index += 1
      continue
    }
    result += char
    index += 1
  }
  return new RegExp(`${result}$`)
}

export function isExcluded(relPath: string, patterns: string[] = []): boolean {
  const normalized = toPosix(relPath)
  if (normalized.split('/').some(segment => DEFAULT_EXCLUDES.has(segment))) {
    return true
  }
  return patterns.some(pattern => matchesGlob(normalized, pattern))
}

export function resolveOutputFiles(projectDir: string, decl: OutputDecl, mode: string): ResolvedFile[] {
  const pattern = decl.path.replaceAll('{mode}', mode)
  const absPattern = path.resolve(projectDir, pattern)
  assertInside(projectDir, absPattern, `产物路径 ${decl.path}`)

  if (!hasGlob(pattern)) {
    const stat = fs.statSync(absPattern, { throwIfNoEntry: false })
    if (!stat) {
      throw new Error(`产物不存在: ${pattern}`)
    }
    if (stat.isDirectory()) {
      return walkFiles(absPattern)
        .map(absPath => ({ absPath, rel: toPosix(path.relative(absPattern, absPath)) }))
        .filter(file => !isExcluded(file.rel, decl.exclude))
    }
    return [{ absPath: absPattern, rel: toPosix(path.basename(absPattern)) }].filter(
      file => !isExcluded(file.rel, decl.exclude),
    )
  }

  const baseAbs = path.resolve(projectDir, globBase(pattern))
  assertInside(projectDir, baseAbs, `产物 glob 基准 ${decl.path}`)

  const matches = globFiles(
    projectDir,
    pattern,
    entry => entry.split(/[\\/]/).some(segment => DEFAULT_EXCLUDES.has(segment)),
  )

  const files: ResolvedFile[] = []
  for (const match of [...matches].sort()) {
    const absPath = path.resolve(projectDir, match)
    assertInside(projectDir, absPath, `产物匹配 ${match}`)

    const stat = fs.statSync(absPath, { throwIfNoEntry: false })
    if (!stat) {
      continue
    }
    if (stat.isDirectory()) {
      for (const file of walkFiles(absPath)) {
        const rel = toPosix(path.relative(absPath, file))
        if (!isExcluded(rel, decl.exclude)) {
          files.push({ absPath: file, rel })
        }
      }
    } else if (stat.isFile()) {
      const rel = toPosix(path.relative(baseAbs, absPath))
      if (!isExcluded(rel, decl.exclude)) {
        files.push({ absPath, rel })
      }
    }
  }
  return files
}

export interface StagedArtifact {
  /** 相对版本目录的 POSIX 路径。 */
  path: string
  /** 文件大小（字节）。 */
  size: number
  /** 文件 sha256（hex）。 */
  sha256: string
}

export function stageOutputs(
  projectDir: string,
  outputs: OutputDecl[],
  mode: string,
  versionDir: string,
): StagedArtifact[] {
  const staged: StagedArtifact[] = []
  const seen = new Map<string, string>()

  for (const decl of outputs) {
    const files = resolveOutputFiles(projectDir, decl, mode).filter(file => !isExcluded(file.rel, decl.exclude))
    if (files.length === 0) {
      throw new Error(`产物为空: ${decl.path}`)
    }

    for (const file of files) {
      const rel = toPosix(file.rel)
      if (!rel || rel.startsWith('..')) {
        throw new Error(`产物路径非法: ${file.rel}`)
      }
      const destination = path.join(versionDir, rel)
      const previous = seen.get(rel)
      if (previous && previous !== file.absPath) {
        throw new Error(`产物路径冲突: ${rel}`)
      }
      if (previous) {
        continue
      }
      seen.set(rel, file.absPath)

      fs.mkdirSync(path.dirname(destination), { recursive: true })
      fs.copyFileSync(file.absPath, destination)

      staged.push({
        path: rel,
        size: fs.statSync(destination).size,
        sha256: sha256File(destination),
      })
    }
  }

  return staged.sort((a, b) => a.path.localeCompare(b.path))
}

export function writeSha256Sums(versionDir: string, artifacts: StagedArtifact[]): void {
  const lines = artifacts.map(artifact => `${artifact.sha256}  ${artifact.path}`)
  fs.writeFileSync(path.join(versionDir, 'SHA256SUMS'), `${lines.join('\n')}\n`)
}

export function atomicWriteJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.tmp-${process.pid}`
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`)
  fs.renameSync(temporary, file)
}

export function atomicWriteText(file: string, value: string, mode = 0o644): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.tmp-${process.pid}`
  fs.writeFileSync(temporary, value, { mode })
  fs.renameSync(temporary, file)
}

export function updateCurrentLink(appRoot: string, version: string): void {
  const current = path.join(appRoot, 'current')
  try {
    const stat = fs.lstatSync(current)
    if (stat.isSymbolicLink() || stat.isFile()) {
      fs.unlinkSync(current)
    } else {
      fs.rmSync(current, { recursive: true, force: true })
    }
  } catch {
    // current 不存在时无需处理
  }
  fs.symlinkSync(version, current, 'dir')
}

export function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file) as unknown as Uint8Array).digest('hex')
}

export function assertInside(rootDir: string, target: string, field: string): void {
  const relative = path.relative(rootDir, target)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`${field} 不能超出工程目录`)
  }
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true })
}

export function pathExists(target: string): boolean {
  return fs.existsSync(target)
}
