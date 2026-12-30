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
import { sha256File } from '../src/hash.ts'
import type { CommandContext } from '../src/context.ts'
import type { ReleaseManifest } from '../src/types.ts'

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

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T
}

const SNAPSHOT_BUILD = `import fs from 'node:fs'
fs.mkdirSync('app/dist', { recursive: true })
fs.writeFileSync('app/dist/index.html', '<html>v1</html>')
`

const PROJECT_BUILD = `import fs from 'node:fs'
fs.mkdirSync('dist', { recursive: true })
fs.writeFileSync('dist/index.txt', 'project-main')
`

interface SnapshotFixtureOptions {
  to?: string
  layout?: 'versioned' | 'flat'
  /** 直接覆盖 release.hooks 的源码（用于配置校验测试）；给了它时忽略 hooksCode。 */
  hooksRaw?: string
}

function createSnapshotFixture(hooksCode = '', fixtureOptions: SnapshotFixtureOptions = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orkit-hooks-snapshot-'))
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'app', 'build.mjs'), SNAPSHOT_BUILD)
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'hooks-snapshot-fixture', private: true, releases: { portal: '1.0.0' } }, null, 2) + '\n',
  )
  const releaseExtra =
    fixtureOptions.hooksRaw !== undefined
      ? `hooks: ${fixtureOptions.hooksRaw},`
      : `hooks: {\n${hooksCode}\n    },`
  const config = `import fs from 'node:fs'
import path from 'node:path'
export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: {
    strategy: 'snapshot',
    outDir: 'release',
    layout: '${fixtureOptions.layout ?? 'versioned'}',
    packOutDir: 'release/packages',
    ${releaseExtra}
  },
  projects: {
    'web-portal': {
      repo: 'self',
      root: 'app',
      kind: 'script',
      inputs: ['app/build.mjs'],
      outputs: ['dist'],
      tasks: { build: 'node app/build.mjs' },
      release: { module: 'portal', artifacts: [{ from: 'app/dist', to: '${fixtureOptions.to ?? 'web/{module}'}' }] },
    },
  },
}
`
  fs.writeFileSync(path.join(dir, 'orkit.config.ts'), config)
  return dir
}

function createProjectFixture(hooksCode = ''): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orkit-hooks-project-'))
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'app', 'build.mjs'), PROJECT_BUILD)
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'hooks-project-fixture', private: true }, null, 2) + '\n')
  const config = `import fs from 'node:fs'
import path from 'node:path'
export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: {
    strategy: 'project',
    outDir: 'release',
    devOutDir: 'release-dev',
    layout: 'versioned',
    hooks: {
${hooksCode}
    },
  },
  projects: {
    app: {
      repo: 'self',
      root: 'app',
      kind: 'script',
      inputs: ['app/build.mjs'],
      outputs: ['dist'],
      tasks: { build: 'node build.mjs' },
      release: { enabled: true, version: '1.0.0' },
    },
  },
}
`
  fs.writeFileSync(path.join(dir, 'orkit.config.ts'), config)
  return dir
}

interface ObservedHook {
  kind: string
  layout: string
  status: string
  releaseId: string
  dir: string
  artifacts: string[]
  absolutePaths: string[]
  projects: Array<{ id: string; dir: string; version?: string; current?: string }>
  manifestPath: string
  releaseInfoPath?: string
}

test('afterRelease（snapshot）：产物落盘后、manifest 写入前执行；改名/补文件后 manifest 重扫，current 保持', async () => {
  const dir = createSnapshotFixture(
    `
    afterRelease: (ctx) => {
      const target = path.join(ctx.dir, 'web', 'portal', '1.0.0')
      fs.writeFileSync(path.join(target, 'extra.txt'), 'hook-added')
      fs.renameSync(path.join(target, 'index.html'), path.join(target, 'renamed.html'))
      fs.writeFileSync(path.join(ctx.workspaceRoot, 'hook-release-observed.json'), JSON.stringify({
        kind: ctx.kind, layout: ctx.layout, status: ctx.status, releaseId: ctx.releaseId,
        dir: ctx.dir, artifacts: ctx.artifacts.map(a => a.path),
        absolutePaths: ctx.artifacts.map(a => a.absolutePath),
        projects: ctx.projects, manifestPath: ctx.manifestPath, releaseInfoPath: ctx.releaseInfoPath,
      }))
      ctx.log('afterRelease hook executed')
    },
    afterPack: () => { throw new Error('afterPack should not run for release') },
    `,
  )
  const result = await releaseCommand(context(dir), options())
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const releaseRoot = path.join(dir, 'release')
  const manifest = readJson<ReleaseManifest>(path.join(releaseRoot, 'manifest.json'))
  assert.equal(manifest.status, 'success')
  const project = manifest.projects[0]
  assert.ok(project)
  assert.deepEqual(project.artifacts.map(item => item.path), ['web/portal/1.0.0/extra.txt', 'web/portal/1.0.0/renamed.html'])
  assert.equal(
    project.artifacts.find(item => item.path === 'web/portal/1.0.0/renamed.html')?.sha256,
    sha256File(path.join(releaseRoot, 'web/portal/1.0.0/renamed.html')),
  )
  assert.equal(
    project.artifacts.find(item => item.path === 'web/portal/1.0.0/extra.txt')?.sha256,
    sha256File(path.join(releaseRoot, 'web/portal/1.0.0/extra.txt')),
  )
  assert.equal(fs.existsSync(path.join(releaseRoot, 'web/portal/1.0.0/index.html')), false)
  assert.equal(fs.readlinkSync(path.join(releaseRoot, 'web/portal/current')), '1.0.0')

  const observed = readJson<ObservedHook>(path.join(dir, 'hook-release-observed.json'))
  assert.equal(observed.kind, 'release')
  assert.equal(observed.layout, 'versioned')
  assert.equal(observed.status, 'success')
  assert.equal(observed.releaseId, manifest.releaseId)
  assert.equal(observed.dir, releaseRoot)
  assert.equal(observed.manifestPath, path.join(releaseRoot, 'manifest.json'))
  assert.equal(observed.releaseInfoPath, path.join(releaseRoot, 'release-info.json'))
  assert.deepEqual(observed.artifacts, ['web/portal/1.0.0/index.html'])
  assert.deepEqual(observed.absolutePaths, [path.join(releaseRoot, 'web/portal/1.0.0/index.html')])
  assert.deepEqual(observed.projects, [{ id: 'self/web-portal', dir: 'app', version: '1.0.0', current: 'web/portal/current' }])
  assert.equal(fs.existsSync(path.join(dir, 'hook-pack-observed.json')), false)
})

test('afterPack（snapshot）：仅打包产物重扫与上下文；不改 current/发布状态，afterRelease 不触发', async () => {
  const dir = createSnapshotFixture(
    `
    afterPack: (ctx) => {
      const target = path.join(ctx.dir, 'web', 'portal')
      fs.writeFileSync(path.join(target, 'pack-extra.txt'), 'pack-added')
      fs.renameSync(path.join(target, 'index.html'), path.join(target, 'index2.html'))
      fs.writeFileSync(path.join(ctx.workspaceRoot, 'hook-pack-observed.json'), JSON.stringify({
        kind: ctx.kind, layout: ctx.layout, status: ctx.status, releaseId: ctx.releaseId,
        dir: ctx.dir, artifacts: ctx.artifacts.map(a => a.path),
        absolutePaths: ctx.artifacts.map(a => a.absolutePath),
        projects: ctx.projects, manifestPath: ctx.manifestPath, releaseInfoPath: ctx.releaseInfoPath,
      }))
    },
    afterRelease: () => { throw new Error('afterRelease should not run for pack') },
    `,
  )
  const result = await releaseCommand(context(dir), options({ packOnly: true }))
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const data = result.data as { packDir: string; releaseId: string }
  const packDir = path.join(dir, 'release', 'packages', data.releaseId)
  assert.equal(data.packDir, packDir)
  assert.equal(fs.readFileSync(path.join(packDir, 'web/portal/index2.html'), 'utf8'), '<html>v1</html>')
  assert.equal(fs.readFileSync(path.join(packDir, 'web/portal/pack-extra.txt'), 'utf8'), 'pack-added')
  assert.equal(fs.existsSync(path.join(dir, 'release', 'web')), false)
  assert.equal(fs.existsSync(path.join(dir, 'release', 'manifest.json')), false)
  assert.equal(fs.existsSync(path.join(dir, '.orkit/state/release-state-prod.json')), false)

  const manifest = readJson<{ packOnly: boolean; status: string; projects: Array<{ artifacts: Array<{ path: string; sha256: string }> }> }>(
    path.join(packDir, 'manifest.json'),
  )
  assert.equal(manifest.packOnly, true)
  assert.equal(manifest.status, 'success')
  assert.deepEqual(manifest.projects[0]?.artifacts.map(item => item.path), ['web/portal/index2.html', 'web/portal/pack-extra.txt'])
  assert.equal(
    manifest.projects[0]?.artifacts.find(item => item.path === 'web/portal/pack-extra.txt')?.sha256,
    sha256File(path.join(packDir, 'web/portal/pack-extra.txt')),
  )

  const observed = readJson<ObservedHook>(path.join(dir, 'hook-pack-observed.json'))
  assert.equal(observed.kind, 'pack')
  assert.equal(observed.layout, 'flat')
  assert.equal(observed.status, 'success')
  assert.equal(observed.dir, packDir)
  assert.equal(observed.manifestPath, path.join(packDir, 'manifest.json'))
  assert.equal(observed.releaseInfoPath, undefined)
  assert.deepEqual(observed.artifacts, ['web/portal/index.html'])
  assert.deepEqual(observed.absolutePaths, [path.join(packDir, 'web/portal/index.html')])
  assert.deepEqual(observed.projects, [{ id: 'self/web-portal', dir: 'app' }])
  assert.equal(Object.hasOwn(observed.projects[0] ?? {}, 'version'), false)
})

test('钩子失败不静默：afterRelease 抛错 → HOOK_FAILED、退出 1、manifest 仍按磁盘内容写出（partial）', async () => {
  const dir = createSnapshotFixture(
    `
    afterRelease: () => { throw new Error('afterRelease boom') },
    `,
  )
  const result = await releaseCommand(context(dir), options())
  assert.equal(result.ok, false)
  assert.equal(result.exitCode, 1)
  const data = result.data as { status: string; failures: Array<{ id: string; code: string; message: string }> }
  assert.equal(data.status, 'partial')
  const hookFailure = data.failures.find(item => item.id === 'release.hooks.afterRelease')
  assert.equal(hookFailure?.code, 'HOOK_FAILED')
  assert.equal(hookFailure?.message, 'afterRelease boom')
  const manifest = readJson<ReleaseManifest>(path.join(dir, 'release', 'manifest.json'))
  assert.equal(manifest.status, 'partial')
  assert.ok(manifest.failures.some(item => item.code === 'HOOK_FAILED' && item.id === 'release.hooks.afterRelease'))
  assert.deepEqual(manifest.projects[0]?.artifacts.map(item => item.path), ['web/portal/1.0.0/index.html'])
  assert.equal((result.error as { code?: string } | undefined)?.code, 'RELEASE_FAILED')
})

test('钩子失败不静默：afterPack 抛错 → HOOK_FAILED、退出 1、pack manifest 仍写出', async () => {
  const dir = createSnapshotFixture(
    `
    afterPack: () => { throw new Error('afterPack boom') },
    `,
  )
  const result = await releaseCommand(context(dir), options({ packOnly: true }))
  assert.equal(result.ok, false)
  assert.equal(result.exitCode, 1)
  const data = result.data as { packDir: string; status: string; failures: Array<{ id: string; code: string; message: string }> }
  assert.equal(data.status, 'partial')
  assert.equal(data.failures[0]?.code, 'HOOK_FAILED')
  assert.equal(data.failures[0]?.id, 'release.hooks.afterPack')
  const manifest = readJson<{ status: string; failures: Array<{ code: string }> }>(path.join(data.packDir, 'manifest.json'))
  assert.equal(manifest.status, 'partial')
  assert.equal(manifest.failures[0]?.code, 'HOOK_FAILED')
})

test('hooks: --dry-run 不调用钩子、不写标记', async () => {
  const dir = createSnapshotFixture(
    `
    afterRelease: (ctx) => { fs.writeFileSync(path.join(ctx.workspaceRoot, 'hook-dryrun-marker.txt'), 'x') },
    afterPack: (ctx) => { fs.writeFileSync(path.join(ctx.workspaceRoot, 'hook-dryrun-marker.txt'), 'x') },
    `,
  )
  const result = await releaseCommand(context(dir), options({ dryRun: true }))
  assert.equal(result.ok, true, JSON.stringify(result.error))
  assert.equal((result.data as { dryRun: boolean; status: string }).dryRun, true)
  assert.equal(fs.existsSync(path.join(dir, 'hook-dryrun-marker.txt')), false)
  assert.equal(fs.existsSync(path.join(dir, 'release')), false)
})

test('afterRelease（project）：归档目录重扫、SHA256SUMS 重写、manifest 更新', async () => {
  const dir = createProjectFixture(
    `
    afterRelease: (ctx) => {
      const target = path.join(ctx.dir, 'app', '1.0.0')
      fs.writeFileSync(path.join(target, 'extra.txt'), 'project-extra')
      fs.renameSync(path.join(target, 'index.txt'), path.join(target, 'main.txt'))
      fs.writeFileSync(path.join(ctx.workspaceRoot, 'hook-project-release-observed.json'), JSON.stringify({
        kind: ctx.kind, layout: ctx.layout, status: ctx.status, releaseId: ctx.releaseId,
        dir: ctx.dir, artifacts: ctx.artifacts.map(a => a.path), projects: ctx.projects,
        manifestPath: ctx.manifestPath, releaseInfoPath: ctx.releaseInfoPath,
      }))
    },
    `,
  )
  const result = await releaseCommand(context(dir), options())
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const releaseRoot = path.join(dir, 'release')
  const targetDir = path.join(releaseRoot, 'app', '1.0.0')
  assert.equal(fs.readFileSync(path.join(targetDir, 'main.txt'), 'utf8'), 'project-main')
  assert.equal(fs.readFileSync(path.join(targetDir, 'extra.txt'), 'utf8'), 'project-extra')
  assert.equal(fs.existsSync(path.join(targetDir, 'index.txt')), false)
  assert.equal(fs.readlinkSync(path.join(releaseRoot, 'app', 'current')), '1.0.0')

  const manifest = readJson<ReleaseManifest>(path.join(releaseRoot, 'manifest.json'))
  assert.equal(manifest.strategy, 'project')
  assert.equal(manifest.status, 'success')
  assert.deepEqual(manifest.projects[0]?.artifacts.map(item => item.path), ['app/1.0.0/extra.txt', 'app/1.0.0/main.txt'])
  assert.equal(
    manifest.projects[0]?.artifacts.find(item => item.path === 'app/1.0.0/main.txt')?.sha256,
    sha256File(path.join(targetDir, 'main.txt')),
  )

  const sums = fs.readFileSync(path.join(targetDir, 'SHA256SUMS'), 'utf8')
  assert.match(sums, /  extra\.txt\n/)
  assert.match(sums, /  main\.txt\n/)
  assert.equal(sums.includes('SHA256SUMS'), false)
  assert.equal(sums.includes('index.txt'), false)

  const observed = readJson<ObservedHook>(path.join(dir, 'hook-project-release-observed.json'))
  assert.equal(observed.kind, 'release')
  assert.equal(observed.layout, 'versioned')
  assert.equal(observed.status, 'success')
  assert.deepEqual(observed.artifacts, ['app/1.0.0/index.txt'])
  assert.deepEqual(observed.projects, [{ id: 'self/app', dir: 'app', version: '1.0.0', current: 'app/current' }])
  assert.equal(observed.releaseInfoPath, undefined)
})

test('afterPack（project）：packDir 下工程目录重扫并写入 pack manifest', async () => {
  const dir = createProjectFixture(
    `
    afterPack: (ctx) => {
      const target = path.join(ctx.dir, 'app')
      fs.writeFileSync(path.join(target, 'pack-extra.txt'), 'project-pack-extra')
      fs.renameSync(path.join(target, 'index.txt'), path.join(target, 'renamed.txt'))
      fs.writeFileSync(path.join(ctx.workspaceRoot, 'hook-project-pack-observed.json'), JSON.stringify({
        kind: ctx.kind, layout: ctx.layout, status: ctx.status, releaseId: ctx.releaseId,
        dir: ctx.dir, artifacts: ctx.artifacts.map(a => a.path), projects: ctx.projects,
        manifestPath: ctx.manifestPath, releaseInfoPath: ctx.releaseInfoPath,
      }))
    },
    `,
  )
  const result = await releaseCommand(context(dir), options({ packOnly: true }))
  assert.equal(result.ok, true, JSON.stringify(result.error))
  const data = result.data as { packDir: string; releaseId: string }
  const packDir = path.join(dir, 'release', 'packages', data.releaseId)
  assert.equal(data.packDir, packDir)
  assert.equal(fs.readFileSync(path.join(packDir, 'app', 'renamed.txt'), 'utf8'), 'project-main')
  assert.equal(fs.readFileSync(path.join(packDir, 'app', 'pack-extra.txt'), 'utf8'), 'project-pack-extra')
  const manifest = readJson<{ packOnly: boolean; projects: Array<{ artifacts: Array<{ path: string }> }> }>(
    path.join(packDir, 'manifest.json'),
  )
  assert.equal(manifest.packOnly, true)
  assert.deepEqual(manifest.projects[0]?.artifacts.map(item => item.path), ['app/pack-extra.txt', 'app/renamed.txt'])
  const observed = readJson<ObservedHook>(path.join(dir, 'hook-project-pack-observed.json'))
  assert.equal(observed.kind, 'pack')
  assert.equal(observed.layout, 'flat')
  assert.deepEqual(observed.artifacts, ['app/index.txt'])
  assert.deepEqual(observed.projects, [{ id: 'self/app', dir: 'app' }])
})

test('release.hooks 配置校验：非对象 / 未知键 / 非函数 → RELEASE_HOOKS', async () => {
  for (const hooksRaw of ["'bad'", '{ before: () => {} }', "{ afterRelease: 'nope' }", '{ afterPack: 42 }']) {
    const dir = createSnapshotFixture('', { hooksRaw })
    await assert.rejects(
      () => loadWorkspace(dir),
      (error: unknown) =>
        error instanceof ConfigError &&
        error.details.some(detail => detail.code === 'RELEASE_HOOKS' && detail.path.startsWith('release.hooks')),
    )
  }
  // 合法配置可加载
  const okDir = createSnapshotFixture('afterRelease: async () => {}, afterPack: () => {},')
  const workspace = await loadWorkspace(okDir)
  assert.equal(typeof workspace.releaseDefaults.hooks.afterRelease, 'function')
  assert.equal(typeof workspace.releaseDefaults.hooks.afterPack, 'function')
})
