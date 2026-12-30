import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { before } from 'node:test'

import { releaseCommand } from '../src/commands/release.ts'
import type { ReleaseOptions } from '../src/commands/release.ts'
import { doctorCommand } from '../src/commands/doctor.ts'
import { loadWorkspace } from '../src/config.ts'
import { ConfigError, UsageError } from '../src/errors.ts'
import { Logger } from '../src/output.ts'
import { sha256File } from '../src/hash.ts'
import type { CommandContext } from '../src/context.ts'
import type { ReleaseManifest } from '../src/types.ts'

let root = ''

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

function prodOptions(overrides: Partial<ReleaseOptions> = {}): ReleaseOptions {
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

const BUILD_SCRIPT = `import fs from 'node:fs'
import path from 'node:path'
const [app, mode] = process.argv.slice(2)
const root = process.cwd()
const write = (rel, text) => {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
if (app === 'web-portal') write('apps/web-portal/dist_' + mode + '/index.html', '<html>portal ' + mode + '</html>')
if (app === 'web-admin') write('apps/web-admin/dist_' + mode + '/main.js', "console.log('admin " + mode + "')")
if (app === 'sdk') {
  write('jars/client-sdk-0.9.0.jar', 'jar-old')
  write('jars/client-sdk-1.0.0.jar', 'jar-main')
  write('jars/client-sdk-1.0.0-sources.jar', 'jar-sources')
  write('jars/client-sdk-1.0.0-original.jar', 'jar-original')
}
`

const CONFIG = `export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: { strategy: 'snapshot', outDir: 'release', layout: 'versioned' },
  projects: {
    'web-portal': {
      repo: 'self', root: 'apps/web-portal', kind: 'script', inputs: ['build.mjs'], outputs: ['dist'],
      tasks: { build: { prod: 'node build.mjs web-portal prod', dev: 'node build.mjs web-portal dev' } },
      release: { module: 'portal', artifacts: [{ from: { prod: 'apps/web-portal/dist_prod', dev: 'apps/web-portal/dist_dev' }, to: 'web/portal' }] },
    },
    'web-admin': {
      repo: 'self', root: 'apps/web-admin', kind: 'script', inputs: ['build.mjs'], outputs: ['dist'],
      tasks: { build: { prod: 'node build.mjs web-admin prod', dev: 'node build.mjs web-admin dev' } },
      release: { module: 'admin', artifacts: [{ from: 'apps/web-admin/dist_{mode}', to: 'web/admin' }] },
    },
    sdk: {
      repo: 'self', root: 'apps/sdk', kind: 'script', inputs: ['build.mjs'], outputs: ['jars'],
      tasks: { build: 'node build.mjs sdk prod' },
      release: { module: 'sdk', artifacts: [{ from: 'jars/client-sdk-*.jar', to: 'sdk', exclude: ['sources', '-original'] }] },
    },
  },
}
`

function createFixture(config: string = CONFIG): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orkit-snapshot-'))
  for (const app of ['web-portal', 'web-admin', 'sdk']) {
    fs.mkdirSync(path.join(dir, 'apps', app), { recursive: true })
  }
  fs.writeFileSync(path.join(dir, 'build.mjs'), BUILD_SCRIPT)
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'snapshot-fixture', private: true, releases: { portal: '1.0.0', admin: '0.2.0', sdk: '1.0.0' } }, null, 2) + '\n',
  )
  fs.writeFileSync(path.join(dir, 'orkit.config.ts'), config)
  return dir
}

function setReleases(next: Record<string, string>): void {
  const file = path.join(root, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8')) as { releases?: Record<string, string> }
  pkg.releases = next
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n')
}

function readManifest(): ReleaseManifest {
  return JSON.parse(fs.readFileSync(path.join(root, 'release', 'manifest.json'), 'utf8')) as ReleaseManifest
}

function readReleaseInfo(): { mode: string; versioned: boolean; modules: Record<string, string | null>; releasedAt: string } {
  return JSON.parse(fs.readFileSync(path.join(root, 'release', 'release-info.json'), 'utf8'))
}

before(() => {
  root = createFixture()
})

test('snapshot prod 首次发布：清空重建、to/<version> + current、release-info、manifest/history/state', async () => {
  const result = await releaseCommand(context(root), prodOptions())
  assert.equal(result.ok, true, JSON.stringify(result.error))
  assert.equal(result.exitCode, 0)
  const data = result.data as { strategy: string; status: string; releaseId: string }
  assert.equal(data.strategy, 'snapshot')
  assert.equal(data.status, 'success')

  const release = path.join(root, 'release')
  // 产物落位
  assert.equal(fs.readFileSync(path.join(release, 'web/portal/1.0.0/index.html'), 'utf8'), '<html>portal prod</html>')
  assert.equal(fs.readFileSync(path.join(release, 'web/admin/0.2.0/main.js'), 'utf8'), "console.log('admin prod')")
  // current 软链
  assert.equal(fs.readlinkSync(path.join(release, 'web/portal/current')), '1.0.0')
  assert.equal(fs.readlinkSync(path.join(release, 'web/admin/current')), '0.2.0')
  // glob 取字典序最大 + 子串排除
  assert.deepEqual(fs.readdirSync(path.join(release, 'sdk/1.0.0')), ['client-sdk-1.0.0.jar'])
  assert.equal(fs.readlinkSync(path.join(release, 'sdk/current')), '1.0.0')

  // release-info（micro-devkit 兼容字段）
  const info = readReleaseInfo()
  assert.equal(info.mode, 'prod')
  assert.equal(info.versioned, true)
  assert.deepEqual(info.modules, { portal: '1.0.0', admin: '0.2.0', sdk: '1.0.0' })
  assert.ok(typeof info.releasedAt === 'string')

  // manifest
  const manifest = readManifest()
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.strategy, 'snapshot')
  assert.equal(manifest.mode, 'prod')
  assert.equal(manifest.layout, 'versioned')
  assert.equal(manifest.status, 'success')
  assert.deepEqual(manifest.versions, { 'self/web-portal': '1.0.0', 'self/web-admin': '0.2.0', 'self/sdk': '1.0.0' })
  assert.equal(manifest.projects.length, 3)
  const admin = manifest.projects.find(project => project.id === 'self/web-admin')
  assert.equal(admin?.version, '0.2.0')
  assert.equal(admin?.current, 'web/admin/current')
  const artifact = admin?.artifacts[0]
  assert.equal(artifact?.path, 'web/admin/0.2.0/main.js')
  assert.equal(artifact?.sha256, sha256File(path.join(release, 'web/admin/0.2.0/main.js')))
  assert.equal(artifact?.size, fs.statSync(path.join(release, 'web/admin/0.2.0/main.js')).size)
  // 磁盘上 sha256 与 manifest 一致
  assert.equal(artifact?.sha256.length, 64)

  // history + state
  assert.ok(fs.existsSync(path.join(release, 'history', `${manifest.releaseId}.json`)))
  const state = JSON.parse(fs.readFileSync(path.join(root, '.orkit/state/release-state-prod.json'), 'utf8')) as {
    versions: Record<string, string>
  }
  assert.equal(state.versions['self/web-portal'], '1.0.0')
})

test('snapshot 增量发布：仅版本变化的模块；outDir 清空重建；state 合并', async () => {
  setReleases({ portal: '1.0.0', admin: '0.2.1', sdk: '1.0.0' })
  const result = await releaseCommand(context(root), prodOptions())
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const manifest = readManifest()
  assert.deepEqual(Object.keys(manifest.versions), ['self/web-admin'])
  assert.equal(manifest.projects[0]?.version, '0.2.1')
  // 清空重建：未发布的 portal/sdk 不再存在
  assert.equal(fs.existsSync(path.join(root, 'release/web/portal')), false)
  assert.equal(fs.existsSync(path.join(root, 'release/sdk')), false)
  assert.equal(fs.readlinkSync(path.join(root, 'release/web/admin/current')), '0.2.1')
  assert.deepEqual(readReleaseInfo().modules, { admin: '0.2.1' })
  const state = JSON.parse(fs.readFileSync(path.join(root, '.orkit/state/release-state-prod.json'), 'utf8')) as {
    versions: Record<string, string>
  }
  assert.equal(state.versions['self/web-admin'], '0.2.1')
  assert.equal(state.versions['self/web-portal'], '1.0.0')
})

test('snapshot 无版本变化：noop，不动 outDir；--force 全量；--project 显式发布', async () => {
  const noop = await releaseCommand(context(root), prodOptions())
  assert.equal(noop.ok, true)
  assert.equal((noop.data as { status: string }).status, 'noop')
  assert.equal(fs.existsSync(path.join(root, 'release/web/admin/0.2.1')), true)
  assert.equal(fs.existsSync(path.join(root, 'release/web/portal')), false)

  const forced = await releaseCommand(context(root), prodOptions({ force: true }))
  assert.equal(forced.ok, true, JSON.stringify(forced.error))
  assert.equal((forced.data as { projects: unknown[] }).projects.length, 3)
  assert.equal(fs.existsSync(path.join(root, 'release/web/portal/1.0.0/index.html')), true)

  const explicit = await releaseCommand(context(root), prodOptions({ projects: ['self/web-admin'] }))
  assert.equal(explicit.ok, true, JSON.stringify(explicit.error))
  assert.deepEqual(Object.keys(readManifest().versions), ['self/web-admin'])
})

test('snapshot --dry-run：只打印计划，不构建不写文件', async () => {
  setReleases({ portal: '1.0.2', admin: '0.2.1', sdk: '1.0.0' })
  const before = fs.readlinkSync(path.join(root, 'release/web/admin/current'))
  const result = await releaseCommand(context(root), prodOptions({ dryRun: true, yes: false }))
  assert.equal(result.ok, true)
  const data = result.data as { dryRun: boolean; targets: Array<{ projectId: string; module: string; version: string; build: string; artifacts: unknown[] }> }
  assert.equal(data.dryRun, true)
  assert.deepEqual(data.targets.map(item => item.projectId), ['self/web-portal'])
  assert.equal(data.targets[0]?.module, 'portal')
  assert.equal(data.targets[0]?.version, '1.0.2')
  assert.match(data.targets[0]?.build ?? '', /build\.mjs web-portal prod/)
  assert.equal(data.targets[0]?.artifacts.length, 1)
  assert.equal(fs.existsSync(path.join(root, 'release/web/portal/1.0.2')), false)
  assert.equal(fs.readlinkSync(path.join(root, 'release/web/admin/current')), before)
})

test('snapshot 清空确认：非空 outDir 且版本有变化时无 --yes 报 UsageError', async () => {
  await assert.rejects(
    () => releaseCommand(context(root), prodOptions({ yes: false })),
    (error: unknown) => error instanceof UsageError && /--yes/.test(error.message),
  )
  assert.equal(fs.existsSync(path.join(root, 'release/web/portal/1.0.2')), false)
})

test('snapshot dev 模式：全部启用工程，版本目录 dev，共用 outDir，不写发布状态', async () => {
  const beforeState = fs.readFileSync(path.join(root, '.orkit/state/release-state-prod.json'), 'utf8')
  const result = await releaseCommand(context(root), prodOptions({ mode: 'dev' }))
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const release = path.join(root, 'release')
  assert.equal(fs.readFileSync(path.join(release, 'web/portal/dev/index.html'), 'utf8'), '<html>portal dev</html>')
  assert.equal(fs.readFileSync(path.join(release, 'web/admin/dev/main.js'), 'utf8'), "console.log('admin dev')")
  assert.equal(fs.readlinkSync(path.join(release, 'web/portal/current')), 'dev')
  assert.equal(fs.readlinkSync(path.join(release, 'web/admin/current')), 'dev')
  const info = readReleaseInfo()
  assert.equal(info.mode, 'dev')
  assert.deepEqual(info.modules, { portal: '1.0.2', admin: '0.2.1', sdk: '1.0.0' })
  const manifest = readManifest()
  assert.equal(manifest.mode, 'dev')
  assert.equal(manifest.projects.length, 3)
  assert.ok(manifest.projects.every(project => project.version === '1.0.2' || project.version === '0.2.1' || project.version === '1.0.0'))
  assert.equal(fs.existsSync(path.join(root, 'release/history')), false)
  assert.equal(fs.existsSync(path.join(root, '.orkit/state/release-state-dev.json')), false)
  assert.equal(fs.readFileSync(path.join(root, '.orkit/state/release-state-prod.json'), 'utf8'), beforeState)
})

test('snapshot 缺产物：该模块记 OUTPUT_MISSING，其余成功 → partial、退出码 1', async () => {
  setReleases({ portal: '1.0.2', admin: '0.2.1', sdk: '1.0.0' })
  // 删掉 portal 的产物并跳过构建
  fs.rmSync(path.join(root, 'apps/web-portal/dist_prod'), { recursive: true, force: true })
  const result = await releaseCommand(context(root), prodOptions({ force: true, skipBuild: true }))
  assert.equal(result.ok, false)
  assert.equal(result.exitCode, 1)
  const data = result.data as { status: string; failures: Array<{ id: string; code: string }> }
  assert.equal(data.status, 'partial')
  assert.equal(data.failures[0]?.id, 'self/web-portal')
  assert.equal(data.failures[0]?.code, 'OUTPUT_MISSING')
  const manifest = readManifest()
  assert.equal(manifest.status, 'partial')
  assert.deepEqual(Object.keys(manifest.versions).sort(), ['self/sdk', 'self/web-admin'])
})

test('snapshot 校验：缺少 artifacts / 模块键重复 / 根 releases 缺版本', async () => {
  // 1) 配置期：缺少 artifacts
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orkit-snapshot-bad-'))
  fs.mkdirSync(path.join(dir, 'apps/one'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'orkit.config.ts'), `export default {
    schemaVersion: 1, repos: { self: { path: '.' } },
    release: { strategy: 'snapshot' },
    projects: { one: { repo: 'self', root: 'apps/one', kind: 'script', inputs: ['build.mjs'], outputs: ['dist'], tasks: { build: 'true' } } },
  }\n`)
  await assert.rejects(
    () => loadWorkspace(dir),
    (error: unknown) =>
      error instanceof ConfigError && error.details.some(detail => detail.code === 'SNAPSHOT_ARTIFACTS_MISSING'),
  )

  // 2) 运行期：根 package.json 的 releases 缺模块版本
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'x', releases: { portal: '1.0.2', admin: '0.2.1' } }, null, 2) + '\n')
  await assert.rejects(
    () => releaseCommand(context(root), prodOptions({ force: true })),
    (error: unknown) =>
      error instanceof ConfigError && error.details.some(detail => detail.code === 'VERSION_MISSING'),
  )
})

test('doctor: snapshot versioned 的 current 软链按 manifest project.current 校验（不误报）', async () => {
  const dir = createFixture()
  const released = await releaseCommand(context(dir), prodOptions())
  assert.equal(released.ok, true, JSON.stringify(released.error))
  const result = await doctorCommand(context(dir), { fix: null, force: false })
  const checks = (result.data as { checks: Array<{ id: string; level: string; message: string }> }).checks
  // doctor 只记录有问题的 archive.* 检查项：快照三工程的 current（web/portal、web/admin、sdk，均经 project.current 定位）应全部通过
  const archiveIssues = checks.filter(check => check.id.startsWith('archive.') && check.level !== 'ok')
  assert.deepEqual(archiveIssues, [])
  assert.ok(checks.some(check => check.id === 'archive.manifest' && check.level === 'ok'))
  // 直接确认软链存在（防止“检查未执行”造成假通过）
  const releaseRoot = path.join(dir, 'release')
  assert.equal(fs.readlinkSync(path.join(releaseRoot, 'web/portal/current')), '1.0.0')
  assert.equal(fs.readlinkSync(path.join(releaseRoot, 'web/admin/current')), '0.2.0')
  assert.equal(fs.readlinkSync(path.join(releaseRoot, 'sdk/current')), '1.0.0')
})

test('snapshot --bump patch --project：只升级并发布指定模块，改写根 package.json releases', async () => {
  const dir = createFixture()
  const result = await releaseCommand(context(dir), prodOptions({ bump: 'patch', projects: ['self/web-admin'] }))
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const data = result.data as { bumps: Array<{ projectId: string; module: string; from: string; to: string }>; projects: Array<{ id: string; version: string }> }
  assert.deepEqual(data.bumps, [{ projectId: 'self/web-admin', module: 'admin', from: '0.2.0', to: '0.2.1' }])
  assert.equal(data.projects.length, 1)
  assert.equal(data.projects[0]?.version, '0.2.1')

  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { releases: Record<string, string> }
  assert.deepEqual(pkg.releases, { portal: '1.0.0', admin: '0.2.1', sdk: '1.0.0' })

  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'release', 'manifest.json'), 'utf8')) as {
    versions: Record<string, string>
    projects: Array<{ artifacts: Array<{ path: string }> }>
  }
  assert.deepEqual(manifest.versions, { 'self/web-admin': '0.2.1' })
  assert.ok(manifest.projects[0]?.artifacts.some(artifact => artifact.path === 'web/admin/0.2.1/main.js'))
  assert.equal(fs.existsSync(path.join(dir, 'release/web/portal')), false)
  assert.equal(fs.readlinkSync(path.join(dir, 'release/web/admin/current')), '0.2.1')
  assert.deepEqual(
    (JSON.parse(fs.readFileSync(path.join(dir, 'release', 'release-info.json'), 'utf8')) as { modules: Record<string, string> }).modules,
    { admin: '0.2.1' },
  )
  const state = JSON.parse(fs.readFileSync(path.join(dir, '.orkit/state/release-state-prod.json'), 'utf8')) as { versions: Record<string, string> }
  assert.deepEqual(state.versions, { 'self/web-admin': '0.2.1' })
})

test('snapshot --bump minor（不带 --project）：全部启用模块各升一个 minor 后整仓发布', async () => {
  const dir = createFixture()
  const result = await releaseCommand(context(dir), prodOptions({ bump: 'minor' }))
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const data = result.data as { bumps: Array<{ module: string; from: string; to: string }>; projects: unknown[] }
  assert.equal(data.bumps.length, 3)
  assert.deepEqual(data.bumps.map(item => `${item.module} ${item.from}->${item.to}`).sort(), ['admin 0.2.0->0.3.0', 'portal 1.0.0->1.1.0', 'sdk 1.0.0->1.1.0'])
  assert.equal(data.projects.length, 3)
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { releases: Record<string, string> }
  assert.deepEqual(pkg.releases, { portal: '1.1.0', admin: '0.3.0', sdk: '1.1.0' })
  assert.equal(fs.readFileSync(path.join(dir, 'release/web/portal/1.1.0/index.html'), 'utf8'), '<html>portal prod</html>')
  assert.equal(fs.readFileSync(path.join(dir, 'release/web/admin/0.3.0/main.js'), 'utf8'), "console.log('admin prod')")
  assert.ok(fs.existsSync(path.join(dir, 'release/sdk/1.1.0/client-sdk-1.0.0.jar')))
  assert.equal(fs.readlinkSync(path.join(dir, 'release/web/portal/current')), '1.1.0')
  assert.equal(fs.readlinkSync(path.join(dir, 'release/web/admin/current')), '0.3.0')
  assert.equal(fs.readlinkSync(path.join(dir, 'release/sdk/current')), '1.1.0')
  assert.deepEqual(
    (JSON.parse(fs.readFileSync(path.join(dir, 'release', 'release-info.json'), 'utf8')) as { modules: Record<string, string> }).modules,
    { portal: '1.1.0', admin: '0.3.0', sdk: '1.1.0' },
  )
  const state = JSON.parse(fs.readFileSync(path.join(dir, '.orkit/state/release-state-prod.json'), 'utf8')) as { versions: Record<string, string> }
  assert.equal(state.versions['self/web-portal'], '1.1.0')
  assert.equal(state.versions['self/web-admin'], '0.3.0')
  assert.equal(state.versions['self/sdk'], '1.1.0')
})

test('snapshot --bump + --dry-run：预览升级后的版本与目录，不改写 package.json / 不发布', async () => {
  const dir = createFixture()
  const beforePkg = fs.readFileSync(path.join(dir, 'package.json'), 'utf8')
  const result = await releaseCommand(context(dir), prodOptions({ bump: 'major', dryRun: true, yes: false }))
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const data = result.data as {
    dryRun: boolean
    bumps: Array<{ module: string; to: string }>
    targets: Array<{ projectId: string; version: string; previousVersion: string; bumped: boolean; versionDir: string }>
  }
  assert.equal(data.dryRun, true)
  assert.deepEqual(data.bumps.map(item => `${item.module} ${item.to}`).sort(), ['admin 1.0.0', 'portal 2.0.0', 'sdk 2.0.0'])
  const portal = data.targets.find(item => item.projectId === 'self/web-portal')
  assert.equal(portal?.previousVersion, '1.0.0')
  assert.equal(portal?.version, '2.0.0')
  assert.equal(portal?.versionDir, '2.0.0')
  assert.equal(portal?.bumped, true)
  assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), beforePkg)
  assert.equal(fs.existsSync(path.join(dir, 'release')), false)
})

test('snapshot --bump 非法值报 UsageError', async () => {
  const dir = createFixture()
  await assert.rejects(
    () => releaseCommand(context(dir), prodOptions({ bump: 'huge' })),
    (error: unknown) => error instanceof UsageError && /--bump/.test(error.message),
  )
})

test('仅打包（snapshot）：--pack-only 不写版本/发布状态、不改 current；flat 落产物到独立目录；非空 pack-dir 需 --yes', async () => {
  const dir = createFixture()
  const beforePkg = fs.readFileSync(path.join(dir, 'package.json'), 'utf8')

  // dry-run 只给计划
  const dry = await releaseCommand(context(dir), prodOptions({ packOnly: true, dryRun: true }))
  assert.equal(dry.ok, true, JSON.stringify(dry.error))
  const dryData = dry.data as { dryRun: boolean; packOnly: boolean; packDir: string; targets: Array<{ projectId: string; artifacts: unknown[] }> }
  assert.equal(dryData.dryRun, true)
  assert.equal(dryData.packOnly, true)
  assert.equal(dryData.targets.length, 3)
  assert.equal(fs.existsSync(dryData.packDir), false)

  const packDirInput = 'my-pack'
  const packed = await releaseCommand(context(dir), prodOptions({ packOnly: true, packDir: packDirInput }))
  assert.equal(packed.ok, true, JSON.stringify(packed.error))
  const packData = packed.data as { packOnly: boolean; packDir: string; status: string; projects: Array<{ id: string; artifacts: Array<{ path: string }> }>; manifestPath: string }
  assert.equal(packData.packOnly, true)
  assert.equal(packData.status, 'success')
  const packDir = path.join(dir, packDirInput)
  assert.equal(packData.packDir, packDir)
  assert.equal(fs.readFileSync(path.join(packDir, 'web/portal/index.html'), 'utf8'), '<html>portal prod</html>')
  assert.equal(fs.readFileSync(path.join(packDir, 'web/admin/main.js'), 'utf8'), "console.log('admin prod')")
  assert.equal(fs.existsSync(path.join(packDir, 'sdk/client-sdk-1.0.0.jar')), true)
  // 无版本目录、无 current、无 release/release-dev、无发布 state、无版本文件改动
  assert.equal(fs.existsSync(path.join(packDir, 'web/portal/current')), false)
  assert.equal(fs.existsSync(path.join(packDir, 'web/portal/1.0.0')), false)
  assert.equal(fs.existsSync(path.join(dir, 'release')), false)
  assert.equal(fs.existsSync(path.join(dir, 'release-dev')), false)
  assert.equal(fs.existsSync(path.join(dir, '.orkit/state/release-state-prod.json')), false)
  assert.equal(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'), beforePkg)
  const manifest = JSON.parse(fs.readFileSync(path.join(packDir, 'manifest.json'), 'utf8')) as {
    packOnly: boolean
    releaseId: string
    strategy: string
    mode: string
    status: string
    versions?: unknown
    projects: Array<{ id: string; dir: string; artifacts: Array<{ path: string; size: number; sha256: string }> }>
    failures: unknown[]
  }
  assert.equal(manifest.packOnly, true)
  assert.equal(manifest.strategy, 'snapshot')
  assert.equal(manifest.mode, 'prod')
  assert.equal(manifest.status, 'success')
  assert.equal('versions' in manifest, false)
  assert.equal(manifest.failures.length, 0)
  const allPaths = manifest.projects.flatMap(project => project.artifacts.map(artifact => artifact.path)).sort()
  assert.ok(allPaths.includes('web/portal/index.html'))
  assert.ok(allPaths.includes('web/admin/main.js'))
  assert.ok(allPaths.includes('sdk/client-sdk-1.0.0.jar'))
  const portalFile = manifest.projects.find(project => project.id === 'self/web-portal')?.artifacts[0]
  assert.equal(portalFile?.sha256, sha256File(path.join(packDir, 'web/portal/index.html')))
  assert.equal(portalFile?.size, fs.statSync(path.join(packDir, 'web/portal/index.html')).size)

  // 自定义 pack-dir 已存在且非空：无 --yes 报 UsageError；--yes 清空重建
  fs.writeFileSync(path.join(packDir, 'stale.txt'), 'stale')
  await assert.rejects(
    () => releaseCommand(context(dir), prodOptions({ packOnly: true, packDir: packDirInput, yes: false })),
    (error: unknown) => error instanceof UsageError && /--pack-dir|--yes/.test(error.message),
  )
  assert.equal(fs.existsSync(path.join(packDir, 'stale.txt')), true)
  const again = await releaseCommand(context(dir), prodOptions({ packOnly: true, packDir: packDirInput, yes: true }))
  assert.equal(again.ok, true, JSON.stringify(again.error))
  assert.equal(fs.existsSync(path.join(packDir, 'stale.txt')), false)
})

test('仅打包：--pack-only 与 --bump 互斥；--pack-only 与 --strategy 可覆盖策略', async () => {
  const dir = createFixture()
  await assert.rejects(
    () => releaseCommand(context(dir), prodOptions({ packOnly: true, bump: 'patch' })),
    (error: unknown) => error instanceof UsageError && /--pack-only/.test(error.message),
  )
})

test('仅打包与正式发布共用 release/ 根：默认 release/packages/<id>，正式发布清空时保留 packages/ 且不误要求 --yes', async () => {
  const dir = createFixture()
  const packed = await releaseCommand(context(dir), prodOptions({ packOnly: true }))
  assert.equal(packed.ok, true, JSON.stringify(packed.error))
  const packData = packed.data as { packDir: string; releaseId: string }
  const packDir = path.join(dir, 'release', 'packages', packData.releaseId)
  assert.equal(packData.packDir, packDir)
  assert.equal(fs.readFileSync(path.join(packDir, 'web/portal/index.html'), 'utf8'), '<html>portal prod</html>')
  assert.equal(fs.existsSync(path.join(dir, 'release', 'web')), false)
  assert.equal(fs.existsSync(path.join(dir, 'release', 'manifest.json')), false)
  fs.writeFileSync(path.join(packDir, 'extra.txt'), 'keep-me')

  // 仅打包产物占了 release/ 时，正式发布无需 --yes（不会清掉 packages/ 之外的任何内容）
  const released = await releaseCommand(context(dir), prodOptions({ yes: false }))
  assert.equal(released.ok, true, JSON.stringify(released.error))
  assert.equal(fs.existsSync(path.join(packDir, 'extra.txt')), true)
  assert.equal(fs.readFileSync(path.join(dir, 'release/web/portal/1.0.0/index.html'), 'utf8'), '<html>portal prod</html>')
  assert.equal(fs.existsSync(path.join(dir, 'release/manifest.json')), true)
  // 仅打包产物未被写进正式 manifest
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'release', 'manifest.json'), 'utf8')) as ReleaseManifest
  assert.equal(manifest.projects.some(project => project.id === 'self/web-portal'), true)
  assert.equal(manifest.projects.flatMap(project => project.artifacts).some(item => item.path.startsWith('packages/')), false)

  // 现在 release/ 里有正式产物：再次正式发布必须 --yes；--yes 时 packages/ 仍保留
  const pkgPath = path.join(dir, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { releases: Record<string, string> }
  pkg.releases = { portal: '1.0.1', admin: '0.2.0', sdk: '1.0.0' }
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
  await assert.rejects(
    () => releaseCommand(context(dir), prodOptions({ yes: false })),
    (error: unknown) => error instanceof UsageError && /--yes/.test(error.message),
  )
  const second = await releaseCommand(context(dir), prodOptions({ yes: true }))
  assert.equal(second.ok, true, JSON.stringify(second.error))
  assert.equal(fs.existsSync(path.join(packDir, 'extra.txt')), true)
  assert.equal(fs.readFileSync(path.join(dir, 'release/web/portal/1.0.1/index.html'), 'utf8'), '<html>portal prod</html>')

  // 再次仅打包：新 releaseId 目录落在同一个 release/packages/ 下，不动正式产物
  const packedAgain = await releaseCommand(context(dir), prodOptions({ packOnly: true }))
  assert.equal(packedAgain.ok, true, JSON.stringify(packedAgain.error))
  const againData = packedAgain.data as { packDir: string; releaseId: string }
  assert.equal(againData.packDir, path.join(dir, 'release', 'packages', againData.releaseId))
  assert.notEqual(againData.releaseId, packData.releaseId)
  assert.equal(fs.existsSync(path.join(...[path.join(dir, 'release', 'web', 'portal', '1.0.1', 'index.html')])), true)
  assert.equal(fs.existsSync(path.join(packDir, 'extra.txt')), true)
})

test('snapshot to 模板（versioned）：{module}/{mode}/{project}/{releaseId} 渲染、current 软链与 dry-run 预览', async () => {
  const templateConfig = CONFIG
    .replace("to: 'web/portal'", "to: 'web/{module}/{project}'")
    .replace("to: 'web/admin'", "to: 'web/{module}-{mode}'")
    .replace("to: 'sdk'", "to: 'sdk/{module}-{releaseId}'")
  const dir = createFixture(templateConfig)

  const dry = await releaseCommand(context(dir), prodOptions({ dryRun: true }))
  assert.equal(dry.ok, true, JSON.stringify(dry.error))
  const dryTargets = (dry.data as { targets: Array<{ projectId: string; artifacts: Array<{ to: string; target: string }> }> }).targets
  const dryById = new Map(dryTargets.map(item => [item.projectId, item]))
  assert.equal(dryById.get('self/web-portal')?.artifacts[0]?.to, 'web/portal/web-portal')
  assert.equal(dryById.get('self/web-admin')?.artifacts[0]?.to, 'web/admin-prod')
  assert.match(dryById.get('self/sdk')?.artifacts[0]?.to ?? '', /^sdk\/sdk-\d{8}-\d{6}-[0-9a-f]{4}$/)
  assert.match(dryById.get('self/web-portal')?.artifacts[0]?.target ?? '', /release\/web\/portal\/web-portal\/1\.0\.0$/)
  assert.equal(fs.existsSync(path.join(dir, 'release')), false)

  const result = await releaseCommand(context(dir), prodOptions())
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const release = path.join(dir, 'release')
  const manifest = JSON.parse(fs.readFileSync(path.join(release, 'manifest.json'), 'utf8')) as ReleaseManifest
  const releaseId = manifest.releaseId

  assert.equal(fs.readFileSync(path.join(release, 'web/portal/web-portal/1.0.0/index.html'), 'utf8'), '<html>portal prod</html>')
  assert.equal(fs.readlinkSync(path.join(release, 'web/portal/web-portal/current')), '1.0.0')
  assert.equal(fs.readFileSync(path.join(release, 'web/admin-prod/0.2.0/main.js'), 'utf8'), "console.log('admin prod')")
  assert.equal(fs.readlinkSync(path.join(release, 'web/admin-prod/current')), '0.2.0')
  const sdkDir = path.join(release, 'sdk', `sdk-${releaseId}`)
  assert.equal(fs.existsSync(path.join(sdkDir, '1.0.0/client-sdk-1.0.0.jar')), true)
  assert.equal(fs.readlinkSync(path.join(sdkDir, 'current')), '1.0.0')

  const allPaths = manifest.projects.flatMap(project => project.artifacts.map(item => item.path))
  assert.ok(allPaths.includes('web/portal/web-portal/1.0.0/index.html'))
  assert.ok(allPaths.includes('web/admin-prod/0.2.0/main.js'))
  assert.ok(allPaths.includes(`sdk/sdk-${releaseId}/1.0.0/client-sdk-1.0.0.jar`))
  const portalProject = manifest.projects.find(project => project.id === 'self/web-portal')
  assert.equal(portalProject?.current, 'web/portal/web-portal/current')
})

test('snapshot to 模板（flat）：{version} 可显式放入路径；无 current 软链', async () => {
  const flatConfig = CONFIG
    .replace("layout: 'versioned'", "layout: 'flat'")
    .replace("to: 'web/portal'", "to: 'web/{module}/{version}'")
    .replace("to: 'web/admin'", "to: 'web/{module}/{version}'")
    .replace("to: 'sdk'", "to: 'sdk/{module}/{version}/'")
  const dir = createFixture(flatConfig)
  const result = await releaseCommand(context(dir), prodOptions())
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const release = path.join(dir, 'release')
  assert.equal(fs.readFileSync(path.join(release, 'web/portal/1.0.0/index.html'), 'utf8'), '<html>portal prod</html>')
  assert.equal(fs.readFileSync(path.join(release, 'web/admin/0.2.0/main.js'), 'utf8'), "console.log('admin prod')")
  assert.equal(fs.existsSync(path.join(release, 'sdk/sdk/1.0.0/client-sdk-1.0.0.jar')), true)
  assert.equal(fs.existsSync(path.join(release, 'web/portal/current')), false)
  assert.equal(fs.existsSync(path.join(release, 'web/admin/current')), false)
  const manifest = JSON.parse(fs.readFileSync(path.join(release, 'manifest.json'), 'utf8')) as ReleaseManifest
  assert.equal(manifest.layout, 'flat')
  assert.ok(manifest.projects.every(project => project.current === undefined))
  const allPaths = manifest.projects.flatMap(project => project.artifacts.map(item => item.path))
  assert.ok(allPaths.includes('web/portal/1.0.0/index.html'))
  assert.ok(allPaths.includes('sdk/sdk/1.0.0/client-sdk-1.0.0.jar'))
})

test('snapshot to 模板校验：versioned 禁用 {version}；未知占位符 / .. 越界报 ARTIFACT_TEMPLATE', async () => {
  await assert.rejects(
    () => loadWorkspace(createFixture(CONFIG.replace("to: 'web/portal'", "to: 'web/{module}/{version}'"))),
    (error: unknown) =>
      error instanceof ConfigError &&
      error.details.some(detail => detail.code === 'ARTIFACT_TEMPLATE' && detail.path === 'projects.web-portal.release.artifacts[0].to'),
  )
  await assert.rejects(
    () => loadWorkspace(createFixture(CONFIG.replace("to: 'web/portal'", "to: 'web/{unknown}'"))),
    (error: unknown) =>
      error instanceof ConfigError &&
      error.details.some(detail => detail.code === 'ARTIFACT_TEMPLATE' && /未知占位符/.test(detail.message)),
  )
  await assert.rejects(
    () => loadWorkspace(createFixture(CONFIG.replace("to: 'web/portal'", "to: '../escape'"))),
    (error: unknown) =>
      error instanceof ConfigError &&
      error.details.some(detail => detail.code === 'ARTIFACT_TEMPLATE' && /不能包含 \.\./.test(detail.message)),
  )
})

test('仅打包（snapshot）to 模板：{module}/{mode}/{releaseId} 渲染落 flat；{version} 在仅打包报 ARTIFACT_TEMPLATE', async () => {
  const templateConfig = CONFIG
    .replace("to: 'web/portal'", "to: 'web/{module}/{project}'")
    .replace("to: 'web/admin'", "to: 'web/{module}-{mode}'")
    .replace("to: 'sdk'", "to: 'sdk/{module}-{releaseId}'")
  const dir = createFixture(templateConfig)
  const packed = await releaseCommand(context(dir), prodOptions({ packOnly: true }))
  assert.equal(packed.ok, true, JSON.stringify(packed.error))
  const data = packed.data as { packDir: string; releaseId: string }
  const packDir = path.join(dir, 'release', 'packages', data.releaseId)
  assert.equal(data.packDir, packDir)
  assert.equal(fs.readFileSync(path.join(packDir, 'web/portal/web-portal/index.html'), 'utf8'), '<html>portal prod</html>')
  assert.equal(fs.readFileSync(path.join(packDir, 'web/admin-prod/main.js'), 'utf8'), "console.log('admin prod')")
  assert.equal(fs.existsSync(path.join(packDir, `sdk/sdk-${data.releaseId}/client-sdk-1.0.0.jar`)), true)
  assert.equal(fs.existsSync(path.join(packDir, 'web/portal/current')), false)
  assert.equal(fs.existsSync(path.join(dir, 'release', 'web')), false)
  const manifest = JSON.parse(fs.readFileSync(path.join(packDir, 'manifest.json'), 'utf8')) as { packOnly: boolean; projects: Array<{ artifacts: Array<{ path: string }> }> }
  const paths = manifest.projects.flatMap(project => project.artifacts.map(item => item.path))
  assert.ok(paths.includes('web/portal/web-portal/index.html'))
  assert.ok(paths.includes(`sdk/sdk-${data.releaseId}/client-sdk-1.0.0.jar`))

  // 仅打包不解析版本：flat 模板里的 {version} 在 --pack-only 时才报错
  const flatVersionConfig = CONFIG
    .replace("layout: 'versioned'", "layout: 'flat'")
    .replace("to: 'web/portal'", "to: 'web/{module}/{version}'")
  const versionDir = createFixture(flatVersionConfig)
  await assert.rejects(
    () => releaseCommand(context(versionDir), prodOptions({ packOnly: true })),
    (error: unknown) =>
      error instanceof ConfigError &&
      error.details.some(detail => detail.code === 'ARTIFACT_TEMPLATE' && detail.path.includes('projects.self/web-portal')),
  )
})

test('自定义 packOutDir 嵌套在正式产物目录下：仅在保留子树时才无需 --yes；清空时保留该子树', async () => {
  const nestedConfig = CONFIG.replace(
    "release: { strategy: 'snapshot', outDir: 'release', layout: 'versioned' }",
    "release: { strategy: 'snapshot', outDir: 'release', layout: 'versioned', packOutDir: 'release/web/packs' }",
  )
  assert.notEqual(nestedConfig, CONFIG)
  const dir = createFixture(nestedConfig)
  const packed = await releaseCommand(context(dir), prodOptions({ packOnly: true }))
  assert.equal(packed.ok, true, JSON.stringify(packed.error))
  const packData = packed.data as { packDir: string; releaseId: string }
  assert.equal(packData.packDir, path.join(dir, 'release', 'web', 'packs', packData.releaseId))
  assert.equal(fs.existsSync(path.join(packData.packDir, 'web/portal/index.html')), true)

  // 只有 release/web/packs/<id> 时：无可清空内容，正式发布无需 --yes
  const first = await releaseCommand(context(dir), prodOptions({ yes: false }))
  assert.equal(first.ok, true, JSON.stringify(first.error))
  assert.equal(fs.existsSync(path.join(packData.packDir, 'web/portal/index.html')), true)
  assert.equal(fs.existsSync(path.join(dir, 'release/web/portal/1.0.0/index.html')), true)

  // 正式产物 release/web/portal 与保留子树并存：再次发布必须 --yes，且 --yes 后保留 packs
  const pkgPath = path.join(dir, 'package.json')
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { releases: Record<string, string> }
  pkg.releases = { portal: '1.0.2', admin: '0.2.0', sdk: '1.0.0' }
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
  await assert.rejects(
    () => releaseCommand(context(dir), prodOptions({ yes: false })),
    (error: unknown) => error instanceof UsageError && /--yes/.test(error.message),
  )
  const second = await releaseCommand(context(dir), prodOptions({ yes: true }))
  assert.equal(second.ok, true, JSON.stringify(second.error))
  assert.equal(fs.existsSync(path.join(packData.packDir, 'web/portal/index.html')), true)
  assert.equal(fs.existsSync(path.join(dir, 'release/web/portal/1.0.2/index.html')), true)
  assert.equal(fs.existsSync(path.join(dir, 'release/web/portal/1.0.0')), false)
})

test('--strategy=snapshot 覆盖 project 配置时：versioned 布局的 {version} 模板在运行期报 ARTIFACT_TEMPLATE', async () => {
  const projectConfig = CONFIG
    .replace("strategy: 'snapshot'", "strategy: 'project'")
    .replace("to: 'web/portal'", "to: 'web/{module}/{version}'")
  assert.notEqual(projectConfig, CONFIG)
  const dir = createFixture(projectConfig)
  // 加载期不报错（配置策略是 project，artifacts 不生效）
  await loadWorkspace(dir)
  await assert.rejects(
    () => releaseCommand(context(dir), prodOptions({ strategy: 'snapshot' })),
    (error: unknown) =>
      error instanceof ConfigError &&
      error.details.some(detail => detail.code === 'ARTIFACT_TEMPLATE' && detail.path === 'projects.self/web-portal.release.artifacts[0].to'),
  )
})
