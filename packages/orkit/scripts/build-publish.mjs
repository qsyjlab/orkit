#!/usr/bin/env node

// 组装 npm 发布产物：
// 1. 用 tsc 把 src/**/*.ts 编译到 dist/（JS + .d.ts，.ts 相对导入重写为 .js）
// 2. 生成 publish/ 目录：只放 dist、bin 和精简后的 package.json
// 本地开发与 workspace 解析仍走 src/**/*.ts，本脚本只在发布时使用。

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const publishDir = path.join(packageDir, 'publish')
const distDir = path.join(packageDir, 'dist')

const sourceManifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'))

function findTsc() {
  const candidates = [
    path.join(packageDir, 'node_modules', 'typescript', 'lib', 'tsc.js'),
    path.join(packageDir, '..', '..', 'node_modules', 'typescript', 'lib', 'tsc.js'),
  ]
  const entry = candidates.find(candidate => fs.existsSync(candidate))
  if (!entry) {
    throw new Error('未找到 typescript，请先在仓库根执行 pnpm install')
  }
  return entry
}

fs.rmSync(distDir, { recursive: true, force: true })
const build = spawnSync(process.execPath, [findTsc(), '-p', 'tsconfig.build.json'], {
  cwd: packageDir,
  stdio: 'inherit',
})
if (build.status !== 0) {
  process.exit(build.status ?? 1)
}

fs.rmSync(publishDir, { recursive: true, force: true })
fs.mkdirSync(path.join(publishDir, 'bin'), { recursive: true })
fs.cpSync(distDir, path.join(publishDir, 'dist'), { recursive: true })
fs.copyFileSync(
  path.join(packageDir, 'bin', 'orkit.mjs'),
  path.join(publishDir, 'bin', 'orkit.mjs'),
)


// 发布清单：入口指向 dist，保留 bin / engines，不携带 devDependencies 与 workspace 字段。
const publishManifest = {
  name: sourceManifest.name,
  version: sourceManifest.version,
  description: sourceManifest.description,
  license: sourceManifest.license,
  author: sourceManifest.author,
  repository: sourceManifest.repository,
  homepage: sourceManifest.homepage,
  bugs: sourceManifest.bugs,
  type: 'module',
  main: './dist/index.js',
  types: './dist/index.d.ts',
  bin: sourceManifest.bin,
  exports: {
    '.': {
      types: './dist/index.d.ts',
      default: './dist/index.js',
    },
    './dev': {
      types: './dist/dev-helper.d.ts',
      default: './dist/dev-helper.js',
    },
  },
  files: ['dist', 'bin'],
  engines: sourceManifest.engines,
  keywords: sourceManifest.keywords,
  publishConfig: { access: 'public' },
}

fs.writeFileSync(
  path.join(publishDir, 'package.json'),
  `${JSON.stringify(publishManifest, null, 2)}\n`,
)

// README / LICENSE 随包分发（cwd 为 packages/orkit 时用相对路径；脚本内以 packageDir 定位仓库根）
const repoRoot = path.resolve(packageDir, '..', '..')
for (const [fileName, source] of [
  ['README.md', path.join(repoRoot, 'README.md')],
  ['LICENSE', path.join(repoRoot, 'LICENSE')],
]) {
  if (fs.existsSync(source)) {
    fs.copyFileSync(source, path.join(publishDir, fileName))
  }
}

const entries = fs.readdirSync(path.join(publishDir, 'dist')).length
process.stdout.write(
  `[orkit] 发布产物已生成: ${path.relative(process.cwd(), publishDir)} (dist ${entries} 项, ${publishManifest.name}@${publishManifest.version})\n`,
)
