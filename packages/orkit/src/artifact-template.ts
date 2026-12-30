/**
 * snapshot 产物目标（release.artifacts[].to）的声明式路径模板。
 *
 * 支持占位符：
 * - `{project}`   工程短 id（project.id）
 * - `{repo}`      仓库 id（project.repoId）
 * - `{module}`    发布模块键（release.module ?? project.id）
 * - `{mode}`      模式（prod / dev / 自定义）
 * - `{strategy}`  project | snapshot
 * - `{releaseId}` 本次发布/打包 id（YYYYMMDD-HHmmss-hex4）
 * - `{version}`   模块版本；仅正式发布且布局为 flat 时可用。
 *                  versioned 布局由 orkit 自动追加 `<version>/` 目录，模板中不可用；
 *                  仅打包不解析版本，模板中不可用。
 *
 * 例：`to: 'web/{module}'`、`to: 'web/{module}-{mode}'`、
 *     flat 正式发布 `to: 'web/{module}/{version}'`。
 */
import path from 'node:path'

export const ARTIFACT_TEMPLATE_VARS = [
  'project',
  'repo',
  'module',
  'mode',
  'strategy',
  'releaseId',
  'version',
] as const

export type ArtifactTemplateVar = (typeof ARTIFACT_TEMPLATE_VARS)[number]

export interface ArtifactTemplateContext {
  /** project.id（短 id）。 */
  project: string
  /** project.repoId。 */
  repo: string
  /** 发布模块键（release.module ?? project.id）。 */
  module: string
  mode: string
  strategy: 'project' | 'snapshot'
  releaseId: string
  /** 仅 flat 正式发布传入；versioned 与仅打包不传。 */
  version?: string
}

const PLACEHOLDER = /\{([^{}]*)\}/g
const KNOWN_VARS = new Set<string>(ARTIFACT_TEMPLATE_VARS)

/** 提取模板中出现的占位符名（去重保序）。 */
export function artifactTemplateVars(template: string): string[] {
  const names: string[] = []
  for (const match of template.matchAll(PLACEHOLDER)) {
    const name = match[1]?.trim() ?? ''
    if (!names.includes(name)) {
      names.push(name)
    }
  }
  return names
}

/** 模板是否使用了 `{version}`。 */
export function usesVersionPlaceholder(template: string): boolean {
  return artifactTemplateVars(template).includes('version')
}

/**
 * 配置加载期校验（不依赖运行时取值）：
 * - 占位符必须都是已知变量；
 * - 静态路径必须是相对路径、不得包含 `..`；
 * - 不允许残留无法识别的花括号。
 */
export function validateArtifactTargetTemplate(template: string): string[] {
  const errors: string[] = []
  for (const name of artifactTemplateVars(template)) {
    if (!KNOWN_VARS.has(name)) {
      errors.push(`未知占位符 {${name}}；支持：${ARTIFACT_TEMPLATE_VARS.map(v => `{${v}}`).join(' ')}`)
    }
  }
  if (/[{}]/.test(template.replace(PLACEHOLDER, ''))) {
    errors.push('占位符格式非法：请使用 {name}（花括号内不能为空或嵌套）')
  }
  const sample = template.replace(PLACEHOLDER, 'x')
  if (path.isAbsolute(sample) || sample.startsWith('/') || /^[A-Za-z]:[\\/]/.test(sample)) {
    errors.push('to 必须是相对发布根 outDir 的路径')
  }
  if (sample.split(/[\\/]+/).includes('..')) {
    errors.push('to 不能包含 ..（不能越出发布根 outDir）')
  }
  if (!sample.replace(/[\\/]+/g, '')) {
    errors.push('to 不能为空')
  }
  return errors
}

/** 渲染 `to` 模板；未知占位符、缺版本或非法路径抛出 Error。 */
export function renderArtifactTarget(template: string, context: ArtifactTemplateContext): string {
  const staticErrors = validateArtifactTargetTemplate(template)
  if (staticErrors.length > 0) {
    throw new Error(`产物目标模板无效（${template}）：${staticErrors.join('；')}`)
  }
  const rendered = template.replace(PLACEHOLDER, (_whole, raw: string) => {
    const name = raw.trim()
    if (name === 'version') {
      if (context.version === undefined) {
        throw new Error(
          `产物目标模板 ${template} 使用了 {version}，但当前场景不解析版本（仅打包不读版本；versioned 布局会自动追加 <version>/ 目录，无需写 {version}）`,
        )
      }
      return context.version
    }
    if (name in context) {
      return String(context[name as keyof ArtifactTemplateContext] ?? '')
    }
    throw new Error(`产物目标模板 ${template} 含未知占位符 {${name}}`)
  })
  const trailingSlash = template.endsWith('/')
  const normalized = rendered.replace(/[\\/]+/g, '/').replace(/\/+$/g, '')
  if (!normalized || normalized.split('/').includes('..') || normalized.startsWith('/')) {
    throw new Error(`产物目标模板渲染结果非法：${template} -> ${rendered}`)
  }
  return trailingSlash ? `${normalized}/` : normalized
}
