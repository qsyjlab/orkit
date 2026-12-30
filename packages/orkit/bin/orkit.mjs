#!/usr/bin/env node

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
// 仓库内使用 src 的 TypeScript 源码；npm 包只带编译产物 dist。
const srcCli = path.join(here, '..', 'src', 'cli.ts')
const distCli = path.join(here, '..', 'dist', 'cli.js')
const cliPath = fs.existsSync(srcCli) ? srcCli : distCli

if (!fs.existsSync(cliPath)) {
  console.error('[orkit] 找不到 CLI 入口，请重新安装 orkit')
  process.exit(1)
}

const stripEnabled = process.execArgv.some(
  arg => arg === '--experimental-strip-types' || arg === '--experimental-transform-types',
)

if (stripEnabled) {
  const { main } = await import(cliPath)
  process.exitCode = await main(process.argv.slice(2))
} else {
  const child = spawn(
    process.execPath,
    [
      '--experimental-strip-types',
      '--disable-warning=ExperimentalWarning',
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      cliPath,
      ...process.argv.slice(2),
    ],
    { stdio: 'inherit' },
  )

  // 终端 Ctrl+C 会同时发给父子进程；父进程等子进程完成清理后再退出。
  const forward = signal => {
    if (!child.killed) {
      child.kill(signal)
    }
  }
  process.on('SIGINT', () => forward('SIGINT'))
  process.on('SIGTERM', () => forward('SIGTERM'))

  child.on('error', error => {
    console.error(`[orkit] 启动失败: ${error.message}`)
    process.exitCode = 1
  })

  child.on('exit', (code, signal) => {
    if (signal === 'SIGINT' || signal === 'SIGTERM') {
      process.exitCode = 130
      return
    }
    process.exitCode = code ?? 1
  })
}
