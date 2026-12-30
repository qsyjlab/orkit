import type { Logger } from './output.ts'

export interface CommandContext {
  /** 起始目录；默认 process.cwd()，之后的配置查找仍会向上。 */
  cwd: string
  /** 是否输出 JSON；默认 false。 */
  json: boolean
  /** 环境 profile；默认 'dev'。 */
  profile: string
  /** 是否展开细节日志；默认 false。 */
  verbose: boolean
  /** 是否只输出错误与最终结果；默认 false。 */
  quiet: boolean
  /** 已按 json / color 配置构造的日志器。 */
  logger: Logger
}

export interface CommandError {
  /** 稳定错误码，例如 CONFIG_INVALID / BUILD_FAILED。 */
  code: string
  /** 人类可读错误。 */
  message: string
  /** 结构化细节；默认无。 */
  details?: unknown
}

export interface CommandResult {
  /** 是否成功。 */
  ok: boolean
  /** 退出码：0 成功、1 执行失败、2 用法/配置错误、130 中断。 */
  exitCode: number
  /** 结构化结果；默认无。 */
  data?: unknown
  /** 失败信息；ok=true 时默认无。 */
  error?: CommandError
  /** 命令已自行写出结构化结果（如 dev 的常驻输出）。 */
  streamed?: boolean
}
