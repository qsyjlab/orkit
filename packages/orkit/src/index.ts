import type { OrkitConfig } from './types.ts'

/** 配置类型入口：仅提供类型与恒等包装，不做运行期校验。 */
export function defineWorkspace(config: OrkitConfig): OrkitConfig {
  return config
}

export type {
  OrkitConfig,
  ProjectConfig,
  RepoConfig,
  OutputDecl,
  TaskName,
  TaskOverride,
  CommandSpec,
  RuntimeConfig,
  ReleaseConfig,
  ReleaseHook,
  ReleaseHookArtifact,
  ReleaseHookContext,
  ReleaseHookProject,
  ReleaseHooks,
  EnvConfig,
  MicroRole,
} from './types.ts'
