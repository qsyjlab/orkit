import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import type { Logger } from './output.ts'

export interface RunShellOptions {
  /** 要执行的 shell 命令；必填。 */
  command: string
  /** 执行目录；必填。 */
  cwd: string
  /** 环境变量；默认 process.env。 */
  env?: NodeJS.ProcessEnv
  /** 日志文件；默认不写文件。 */
  logFile?: string
  /** 终端输出前缀；默认无。 */
  prefix?: string
  /** 超时毫秒；默认 0（不超时）。 */
  timeoutMs?: number
  /** 终端日志器；默认无（只写日志文件）。 */
  logger?: Logger
}

export interface RunShellResult {
  /** 退出码；被信号终止时为 null。 */
  code: number | null
  /** 终止信号；正常退出时为 null。 */
  signal: NodeJS.Signals | null
  /** 耗时毫秒。 */
  durationMs: number
  /** 实际日志文件路径；默认无。 */
  logFile?: string
}

/** 以前台进程组执行构建类命令；stdout/stderr 同时写日志与终端。 */
export function runShell(options: RunShellOptions): Promise<RunShellResult> {
  const startedAt = Date.now()

  if (options.logFile) {
    fs.mkdirSync(path.dirname(options.logFile), { recursive: true })
  }

  return new Promise((resolve, reject) => {
    const child = spawn(options.command, {
      cwd: options.cwd,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: options.env ?? process.env,
    })

    const logStream = options.logFile ? fs.createWriteStream(options.logFile) : null
    const prefix = options.prefix ? `[${options.prefix}] ` : ''

    const handle = (chunk: Buffer): void => {
      logStream?.write(chunk)
      if (options.logger) {
        for (const line of chunk.toString().split('\n')) {
          if (line.length > 0) {
            options.logger.child(`${prefix}${line}`)
          }
        }
      }
    }

    child.stdout?.on('data', handle)
    child.stderr?.on('data', handle)

    let timer: NodeJS.Timeout | null = null
    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill('SIGTERM')
        setTimeout(() => child.kill('SIGKILL'), 5000)
      }, options.timeoutMs)
    }

    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (timer) {
        clearTimeout(timer)
      }
      logStream?.end()
      resolve({
        code,
        signal,
        durationMs: Date.now() - startedAt,
        logFile: options.logFile,
      })
    }

    child.on('error', error => {
      if (timer) {
        clearTimeout(timer)
      }
      logStream?.end()
      reject(error)
    })
    child.on('close', finish)
  })
}
