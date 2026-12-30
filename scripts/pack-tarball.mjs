#!/usr/bin/env node

// 从 packages/orkit/publish/ 生成 npm 安装包 tarball 与 SHA256SUMS.txt。
// 先执行 `pnpm build:publish`（或 `pnpm pack:tarball` 由调用方先构建）。
// 产物写入仓库根 dist-package/（已 gitignore）：orkit-<version>.tgz。

import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const publishDir = path.join(repoRoot, 'packages', 'orkit', 'publish')
const outDir = path.join(repoRoot, 'dist-package')

if (!fs.existsSync(path.join(publishDir, 'package.json'))) {
  console.error('[orkit] 未找到 packages/orkit/publish/package.json，请先运行 pnpm build:publish')
  process.exit(1)
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })

const pack = spawnSync(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['pack', publishDir, '--pack-destination', outDir],
  { cwd: repoRoot, encoding: 'utf8' },
)
if (pack.stdout) {
  process.stdout.write(pack.stdout)
}
if (pack.stderr) {
  process.stderr.write(pack.stderr)
}
if (pack.status !== 0) {
  console.error(`[orkit] npm pack 失败（exit ${pack.status ?? 'unknown'}）`)
  process.exit(pack.status ?? 1)
}

const tarballs = fs.readdirSync(outDir).filter(file => file.endsWith('.tgz'))
if (tarballs.length !== 1) {
  console.error(`[orkit] 期望生成 1 个 .tgz，实际 ${tarballs.length} 个: ${tarballs.join(', ')}`)
  process.exit(1)
}

const tarball = tarballs[0]
const digest = crypto
  .createHash('sha256')
  .update(fs.readFileSync(path.join(outDir, tarball)))
  .digest('hex')
const checksumFile = path.join(outDir, 'SHA256SUMS.txt')
fs.writeFileSync(checksumFile, `${digest}  ${tarball}\n`)

const relative = path.relative(repoRoot, path.join(outDir, tarball))
console.log(`[orkit] tarball: ${relative}`)
console.log(`[orkit] sha256:  ${digest}`)
console.log(`[orkit] checksum: ${path.relative(repoRoot, checksumFile)}`)
