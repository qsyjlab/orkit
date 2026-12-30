import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { releaseCommand } from '../src/commands/release.ts'
import type { ReleaseOptions } from '../src/commands/release.ts'
import { loadWorkspace } from '../src/config.ts'
import { ConfigError } from '../src/errors.ts'
import { Logger } from '../src/output.ts'
import type { CommandContext } from '../src/context.ts'

function context(cwd: string): CommandContext {
  return {
    cwd,
    json: true,
    profile: 'dev',
    verbose: false,
    quiet: true,
    logger: new Logger({ json: true, verbose: false, quiet: true, color: false }),
  }
}

function options(overrides: Partial<ReleaseOptions> = {}): ReleaseOptions {
  return {
    mode: 'prod',
    projects: [],
    dryRun: false,
    skipBuild: false,
    allowDirty: true,
    overwrite: false,
    failFast: false,
    affected: false,
    yes: true,
    ...overrides,
  }
}

function config(projectReleaseExtra = '', releaseExtra = ''): string {
  return `export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: { outDir: 'release', devOutDir: 'release-dev', layout: 'versioned'${releaseExtra} },
  projects: {
    app: {
      repo: 'self', root: 'app', kind: 'script', inputs: ['build.mjs'], outputs: ['dist'],
      tasks: { build: 'node build.mjs' },
      release: { enabled: true${projectReleaseExtra} },
    },
  },
}
`
}

function createFixture(projectReleaseExtra = '', releaseExtra = ''): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orkit-project-release-'))
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'app', 'build.mjs'),
    "import fs from 'node:fs'\nfs.mkdirSync('dist', { recursive: true })\nfs.writeFileSync('dist/main.txt', 'app-main')\n",
  )
  fs.writeFileSync(path.join(dir, 'app', 'package.json'), JSON.stringify({ name: 'app', version: '1.0.0' }, null, 2) + '\n')
  fs.writeFileSync(
    path.join(dir, 'versions.json'),
    JSON.stringify({ schemaVersion: 1, projects: { app: '1.0.0' } }, null, 2) + '\n',
  )
  fs.writeFileSync(path.join(dir, 'orkit.config.ts'), config(projectReleaseExtra, releaseExtra))
  return dir
}

function readJson<T = Record<string, unknown>>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T
}

test('project --bump patch：自动改写 versions.json 与 package.json，并用新版本构建归档', async () => {
  const dir = createFixture()
  const result = await releaseCommand(context(dir), options({ bump: 'patch' }))
  assert.equal(result.ok, true, JSON.stringify(result.error))

  assert.deepEqual(readJson<{ projects: Record<string, string> }>(path.join(dir, 'versions.json')).projects, { app: '1.0.1' })
  assert.equal(readJson<{ version: string }>(path.join(dir, 'app', 'package.json')).version, '1.0.1')
  assert.equal(fs.readFileSync(path.join(dir, 'release', 'app', '1.0.1', 'main.txt'), 'utf8'), 'app-main')
  assert.equal(fs.readlinkSync(path.join(dir, 'release', 'app', 'current')), '1.0.1')
  const manifest = readJson<{ strategy: string; mode: string; status: string; versions: Record<string, string> }>(
    path.join(dir, 'release', 'manifest.json'),
  )
  assert.equal(manifest.strategy, 'project')
  assert.equal(manifest.mode, 'prod')
  assert.equal(manifest.status, 'success')
  assert.deepEqual(manifest.versions, { 'self/app': '1.0.1' })
  assert.ok(fs.existsSync(path.join(dir, 'release', 'history')))
  const state = readJson<{ versions: Record<string, string> }>(path.join(dir, '.orkit/state/release-state-prod.json'))
  assert.deepEqual(state.versions, { 'self/app': '1.0.1' })
})

test('project --bump + --dry-run：只预览升级计划（bumps），不写版本文件、不构建不归档', async () => {
  const dir = createFixture()
  const versionsBefore = fs.readFileSync(path.join(dir, 'versions.json'), 'utf8')
  const pkgBefore = fs.readFileSync(path.join(dir, 'app', 'package.json'), 'utf8')
  const result = await releaseCommand(context(dir), options({ bump: 'minor', dryRun: true }))
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const data = result.data as {
    dryRun: boolean
    bumps: Array<{ projectId: string; from: string; to: string; packageJson: boolean; versionsJson: boolean }>
    projects: Array<{ id: string; version: string }>
  }
  assert.equal(data.dryRun, true)
  assert.deepEqual(data.bumps, [{ projectId: 'self/app', from: '1.0.0', to: '1.1.0', packageJson: true, versionsJson: true }])
  assert.equal(data.projects[0]?.version, '1.1.0')
  assert.equal(fs.readFileSync(path.join(dir, 'versions.json'), 'utf8'), versionsBefore)
  assert.equal(fs.readFileSync(path.join(dir, 'app', 'package.json'), 'utf8'), pkgBefore)
  assert.equal(fs.existsSync(path.join(dir, 'release')), false)
})

test('project release.version 固定时拒绝 --bump（VERSION_PINNED）', async () => {
  const dir = createFixture(", version: '2.0.0'")
  await assert.rejects(
    () => releaseCommand(context(dir), options({ bump: 'patch' })),
    (error: unknown) =>
      error instanceof ConfigError && error.details.some(detail => detail.code === 'VERSION_PINNED'),
  )
  // 未发生任何写入
  assert.equal(readJson<{ projects: Record<string, string> }>(path.join(dir, 'versions.json')).projects.app, '1.0.0')
  assert.equal(fs.existsSync(path.join(dir, 'release')), false)
})

test('仅打包（project）：--pack-only 输出 flat 到 pack-dir，不读/写版本文件、不写 state/release', async () => {
  const dir = createFixture()
  const versionsBefore = fs.readFileSync(path.join(dir, 'versions.json'), 'utf8')
  const pkgBefore = fs.readFileSync(path.join(dir, 'app', 'package.json'), 'utf8')

  // dry-run 不落盘
  const dry = await releaseCommand(context(dir), options({ packOnly: true, dryRun: true, packDir: 'pack-out' }))
  assert.equal(dry.ok, true, JSON.stringify(dry.error))
  const dryData = dry.data as { packOnly: boolean; dryRun: boolean; packDir: string; targets: Array<{ projectId: string }> }
  assert.equal(dryData.packOnly, true)
  assert.equal(dryData.dryRun, true)
  assert.equal(dryData.packDir, path.join(dir, 'pack-out'))
  assert.deepEqual(dryData.targets.map(item => item.projectId), ['self/app'])
  assert.equal(fs.existsSync(path.join(dir, 'pack-out')), false)

  const packed = await releaseCommand(context(dir), options({ packOnly: true, packDir: 'pack-out' }))
  assert.equal(packed.ok, true, JSON.stringify(packed.error))
  const data = packed.data as {
    packOnly: boolean
    packDir: string
    status: string
    manifestPath: string
    projects: Array<{ id: string; dir: string; artifacts: Array<{ path: string; size: number; sha256: string }> }>
  }
  assert.equal(data.packOnly, true)
  assert.equal(data.status, 'success')
  const packDir = path.join(dir, 'pack-out')
  assert.equal(data.packDir, packDir)
  assert.equal(fs.readFileSync(path.join(packDir, 'app', 'main.txt'), 'utf8'), 'app-main')
  assert.equal(fs.existsSync(path.join(packDir, 'app', 'current')), false)
  assert.equal(fs.existsSync(path.join(packDir, 'app', '1.0.0')), false)
  // 版本文件、release 归档、发布状态全部未动
  assert.equal(fs.readFileSync(path.join(dir, 'versions.json'), 'utf8'), versionsBefore)
  assert.equal(fs.readFileSync(path.join(dir, 'app', 'package.json'), 'utf8'), pkgBefore)
  assert.equal(fs.existsSync(path.join(dir, 'release')), false)
  assert.equal(fs.existsSync(path.join(dir, 'release-dev')), false)
  assert.equal(fs.existsSync(path.join(dir, '.orkit/state/release-state-prod.json')), false)

  const manifest = readJson<{
    packOnly: boolean
    releaseId: string
    strategy: string
    mode: string
    status: string
    versions?: unknown
    projects: Array<{ id: string; dir: string; artifacts: Array<{ path: string; size: number; sha256: string }> }>
    failures: unknown[]
  }>(path.join(packDir, 'manifest.json'))
  assert.equal(manifest.packOnly, true)
  assert.equal(manifest.strategy, 'project')
  assert.equal(manifest.mode, 'prod')
  assert.equal(manifest.status, 'success')
  assert.equal('versions' in manifest, false)
  assert.equal(manifest.failures.length, 0)
  const project = manifest.projects[0]
  assert.equal(project?.id, 'self/app')
  assert.equal(project?.dir, 'app')
  assert.equal(project?.artifacts[0]?.path, 'app/main.txt')
  assert.equal(project?.artifacts[0]?.size, fs.statSync(path.join(packDir, 'app', 'main.txt')).size)
  assert.equal(project?.artifacts[0]?.sha256.length, 64)
  assert.equal(fs.existsSync(path.join(packDir, 'SHA256SUMS')), false)

  // 默认 packDir：release/packages/<releaseId>（release.packOutDir 默认 <outDir>/packages）
  const defaultPacked = await releaseCommand(context(dir), options({ packOnly: true }))
  assert.equal(defaultPacked.ok, true, JSON.stringify(defaultPacked.error))
  const defaultData = defaultPacked.data as { packDir: string; releaseId: string }
  assert.match(defaultData.releaseId, /^\d{8}-\d{6}-[0-9a-f]{4}$/)
  assert.equal(defaultData.packDir, path.join(dir, 'release', 'packages', defaultData.releaseId))
  assert.ok(fs.existsSync(path.join(defaultData.packDir, 'manifest.json')))
})

test('仅打包：pack-dir 不能是工作区根/发布归档目录；非空自定义目录需 --yes', async () => {
  const dir = createFixture()
  for (const bad of ['.', 'release', 'release-dev']) {
    await assert.rejects(
      () => releaseCommand(context(dir), options({ packOnly: true, packDir: bad })),
      (error: unknown) => error instanceof Error && error.message.includes('打包目录不能是工作区根或发布归档目录'),
    )
  }
  // 先打包一次创建目录，再放一个陈旧文件
  assert.equal((await releaseCommand(context(dir), options({ packOnly: true, packDir: 'out-pack' }))).ok, true)
  const packDir = path.join(dir, 'out-pack')
  fs.writeFileSync(path.join(packDir, 'stale.txt'), 'stale')
  await assert.rejects(
    () => releaseCommand(context(dir), options({ packOnly: true, packDir: 'out-pack', yes: false })),
    (error: unknown) => error instanceof Error && error.message.includes('打包目录已存在且非空'),
  )
  assert.equal(fs.existsSync(path.join(packDir, 'stale.txt')), true)
  assert.equal((await releaseCommand(context(dir), options({ packOnly: true, packDir: 'out-pack', yes: true }))).ok, true)
  assert.equal(fs.existsSync(path.join(packDir, 'stale.txt')), false)
})

test('仅打包（project）产物缺失：记 OUTPUT_MISSING，退出 1；版本与发布状态仍不被改动', async () => {
  const dir = createFixture()
  // 构建脚本不产出 dist → stageOutputs 报「产物为空」
  fs.writeFileSync(path.join(dir, 'app', 'build.mjs'), "import fs from 'node:fs'\nfs.mkdirSync('dist', { recursive: true })\n")
  const result = await releaseCommand(context(dir), options({ packOnly: true, packDir: 'bad-pack' }))
  assert.equal(result.ok, false)
  assert.equal(result.exitCode, 1)
  const data = result.data as { status: string; failures: Array<{ id: string; code: string }>; manifestPath: string }
  assert.equal(data.status, 'failed')
  assert.equal(data.failures[0]?.code, 'OUTPUT_MISSING')
  const manifest = readJson<{ packOnly: boolean; status: string; failures: unknown[] }>(data.manifestPath)
  assert.equal(manifest.packOnly, true)
  assert.equal(manifest.status, 'failed')
  assert.equal(manifest.failures.length, 1)
  assert.equal(fs.existsSync(path.join(dir, 'release')), false)
  assert.equal(readJson<{ projects: Record<string, string> }>(path.join(dir, 'versions.json')).projects.app, '1.0.0')
})


test('release.packOutDir: 可配置仅打包输出根（默认 release/packages）；--pack-dir 仍可覆盖；空值/与发布根冲突报 RELEASE_DEFAULTS', async () => {
  const dir = createFixture('', ", packOutDir: 'packs'")
  const packed = await releaseCommand(context(dir), options({ packOnly: true }))
  assert.equal(packed.ok, true, JSON.stringify(packed.error))
  const data = packed.data as { packDir: string; releaseId: string; manifestPath: string }
  assert.equal(data.packDir, path.join(dir, 'packs', data.releaseId))
  assert.ok(fs.existsSync(path.join(data.packDir, 'manifest.json')))
  assert.ok(fs.existsSync(path.join(data.packDir, 'app', 'main.txt')))
  // --pack-dir 显式覆盖仍优先
  const custom = await releaseCommand(context(dir), options({ packOnly: true, packDir: 'custom-out' }))
  assert.equal(custom.ok, true, JSON.stringify(custom.error))
  assert.equal((custom.data as { packDir: string }).packDir, path.join(dir, 'custom-out'))

  // 空值 / 非字符串 → 加载期报 RELEASE_DEFAULTS
  const badDir = createFixture('', ", packOutDir: ''")
  await assert.rejects(
    () => loadWorkspace(badDir),
    (error: unknown) =>
      error instanceof ConfigError && error.details.some(detail => detail.code === 'RELEASE_DEFAULTS' && detail.path === 'release.packOutDir'),
  )

  // 与 outDir/devOutDir/工作区根相同 → 加载期报 RELEASE_DEFAULTS（否则正式发布清空时会把仅打包产物一起清掉）
  for (const bad of ["'release'", "'release-dev'", "'.'"]) {
    const conflictDir = createFixture('', `, packOutDir: ${bad}`)
    await assert.rejects(
      () => loadWorkspace(conflictDir),
      (error: unknown) =>
        error instanceof ConfigError && error.details.some(detail => detail.code === 'RELEASE_DEFAULTS' && detail.path === 'release.packOutDir'),
    )
  }

  // 未显式配置时：默认 packOutDir = <outDir>/packages
  const defaultWs = await loadWorkspace(createFixture())
  assert.equal(defaultWs.releaseDefaults.packOutDir, 'release/packages')
})
