import crypto from 'node:crypto'
import fs from 'node:fs'

export function sha256String(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex')
}

export function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file) as unknown as Uint8Array).digest('hex')
}

/** 键升序、无多余空白的 JSON，用于稳定 key 与哈希。 */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortValue(value))
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortValue)
  }
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const result: Record<string, unknown> = {}
    for (const key of Object.keys(source).sort()) {
      result[key] = sortValue(source[key])
    }
    return result
  }
  return value
}

export function hashContent(files: Array<{ path: string; sha256: string | null }>): string {
  return sha256String(stableStringify(files))
}
