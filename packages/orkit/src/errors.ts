export interface ErrorDetail {
  /** 出错位置，如 projects.web.root 或 versions.json。 */
  path: string
  /** 稳定错误码，如 UNKNOWN_FIELD / PROJECT_ROOT。 */
  code: string
  /** 人类可读原因。 */
  message: string
}

/** 用法/配置错误，对应退出码 2。 */
export class UsageError extends Error {
  readonly code = 'USAGE'
  readonly exitCode = 2

  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

export class ConfigError extends Error {
  readonly code = 'CONFIG_INVALID'
  readonly exitCode = 2
  readonly details: ErrorDetail[]

  constructor(message: string, details: ErrorDetail[] = []) {
    super(message)
    this.name = 'ConfigError'
    this.details = details
  }
}

/** 执行期失败（构建、健康检查等），由命令自行决定退出码。 */
export class ExecutionError extends Error {
  readonly code: string
  readonly exitCode: number

  constructor(code: string, message: string, exitCode = 1) {
    super(message)
    this.name = 'ExecutionError'
    this.code = code
    this.exitCode = exitCode
  }
}

export function toErrorDetail(path: string, code: string, message: string): ErrorDetail {
  return { path, code, message }
}
