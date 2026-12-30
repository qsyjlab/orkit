import path from 'node:path'

import { UsageError } from './errors.ts'
import type { Workspace } from './types.ts'

const MODE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export const BUILTIN_MODES = ['dev', 'prod'] as const

export function isValidModeName(value: string): boolean {
  return MODE_NAME.test(value)
}

export function normalizeMode(value: string, fallback = 'prod'): string {
  const mode = value.trim() || fallback
  if (!isValidModeName(mode)) {
    throw new UsageError(
      `--mode 必须是 kebab-case（小写字母/数字/连字符），收到: ${value}`,
    )
  }
  return mode
}

/** 归档根：dev → devOutDir，prod → outDir，自定义 → modeDirs 或 <outDir>-<mode>。 */
export function resolveReleaseRoot(workspace: Workspace, mode: string): string {
  const defaults = workspace.releaseDefaults
  if (mode === 'dev') {
    return path.resolve(workspace.root, defaults.devOutDir)
  }
  if (mode === 'prod') {
    return path.resolve(workspace.root, defaults.outDir)
  }
  const configured = defaults.modeDirs[mode]
  return path.resolve(workspace.root, configured ?? `${defaults.outDir}-${mode}`)
}
