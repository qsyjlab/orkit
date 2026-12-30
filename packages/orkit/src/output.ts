export interface LoggerOptions {
  /** 是否输出 JSON；默认 false（人类输出写 stdout）。 */
  json: boolean
  /** 是否展开细节；默认 false。 */
  verbose: boolean
  /** 是否静默；默认 false。 */
  quiet: boolean
  /** 是否使用 ANSI 颜色；默认按 TTY 自动判断。 */
  color: boolean
}

const ANSI = {
  reset: '\u001b[0m',
  dim: '\u001b[2m',
  red: '\u001b[31m',
  yellow: '\u001b[33m',
  green: '\u001b[32m',
  cyan: '\u001b[36m',
}

export class Logger {
  readonly json: boolean
  readonly verbose: boolean
  readonly quiet: boolean
  private readonly color: boolean

  constructor(options: LoggerOptions) {
    this.json = options.json
    this.verbose = options.verbose
    this.quiet = options.quiet
    this.color = options.color
  }

  /** 人类日志：--json 时写 stderr，避免污染 stdout 的结构化输出。 */
  private write(line: string): void {
    if (this.json) {
      process.stderr.write(`${line}\n`)
    } else {
      process.stdout.write(`${line}\n`)
    }
  }

  info(message: string): void {
    if (this.quiet) {
      return
    }
    this.write(`${this.paint('[orkit]', ANSI.cyan)} ${message}`)
  }

  detail(message: string): void {
    if (!this.verbose || this.quiet) {
      return
    }
    this.write(`${this.paint('[orkit]', ANSI.dim)} ${message}`)
  }

  warn(message: string): void {
    if (this.quiet) {
      return
    }
    process.stderr.write(`${this.paint('[orkit] 警告:', ANSI.yellow)} ${message}\n`)
  }

  error(message: string): void {
    process.stderr.write(`${this.paint('[orkit] 错误:', ANSI.red)} ${message}\n`)
  }

  success(message: string): void {
    if (this.quiet) {
      return
    }
    this.write(`${this.paint('[orkit]', ANSI.green)} ${message}`)
  }

  /** 子进程输出：始终写 stderr，保持 stdout 可解析。 */
  child(message: string): void {
    if (this.quiet) {
      return
    }
    process.stderr.write(`${message}\n`)
  }

  private paint(text: string, color: string): string {
    if (!this.color) {
      return text
    }
    return `${color}${text}${ANSI.reset}`
  }
}

export function shouldUseColor(json: boolean, noColor: boolean): boolean {
  if (json || noColor) {
    return false
  }
  return Boolean(process.stdout.isTTY)
}
