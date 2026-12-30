import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { microPlanCommand } from '../src/commands/micro-plan.ts'
import type { MicroPlanData } from '../src/commands/micro-plan.ts'
import { ConfigError } from '../src/errors.ts'
import { Logger } from '../src/output.ts'
import type { CommandContext } from '../src/context.ts'

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'orkit-micro-plan-'))
}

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

const CONFIG = `export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  projects: {
    server: {
      repo: 'self',
      root: 'apps/server',
      kind: 'script',
      inputs: ['server.mjs'],
      outputs: ['dist'],
      tasks: { dev: 'node server.mjs' },
      runtime: { port: { fixed: 9005 }, health: { http: '/' } },
      release: { enabled: false },
    },
    master: {
      repo: 'self',
      root: 'apps/master',
      kind: 'script',
      inputs: ['server.mjs'],
      outputs: ['dist'],
      tasks: { dev: 'node server.mjs' },
      runtime: { port: { preferred: 5250 }, role: 'master', health: { http: '/' } },
      release: { enabled: false },
    },
    admin: {
      repo: 'self',
      root: 'apps/admin',
      kind: 'script',
      inputs: ['server.mjs'],
      outputs: ['dist'],
      tasks: { dev: 'node server.mjs' },
      runtime: {
        port: { preferred: 5251 },
        role: 'micro',
        entryPrefix: '/admin',
        entryPath: '/admin-page',
        entryProject: 'master',
        health: { http: '/' },
      },
      release: { enabled: false },
    },
  },
}
`

function makeWorkspace(): string {
  const root = tempDir()
  for (const app of ['server', 'master', 'admin']) {
    fs.mkdirSync(path.join(root, 'apps', app), { recursive: true })
    fs.writeFileSync(path.join(root, 'apps', app, 'server.mjs'), '// fixture\n')
  }
  fs.writeFileSync(path.join(root, 'orkit.config.ts'), CONFIG)
  return root
}

test('micro plan（native）: 只列微前端工程，给出计划端口与入口地址', async () => {
  const root = makeWorkspace()
  const result = await microPlanCommand(context(root))
  assert.equal(result.ok, true)
  const data = result.data as MicroPlanData
  assert.equal(data.source, 'native')
  assert.equal(data.root, root)
  assert.deepEqual(data.warnings, [])

  assert.deepEqual(
    data.apps.map(app => app.app),
    ['self/master', 'self/admin'],
  )
  const [master, admin] = data.apps
  assert.equal(master?.role, 'master')
  assert.equal(master?.plannedPort, 5250)
  assert.equal(master?.livePort, null)
  assert.equal(master?.entryUrl, 'http://127.0.0.1:5250')
  assert.equal(admin?.role, 'micro')
  assert.equal(admin?.prefix, '/admin')
  assert.equal(admin?.plannedPort, 5251)
  assert.equal(admin?.livePort, null)
  assert.equal(admin?.entryUrl, 'http://127.0.0.1:5250/admin-page')
})

test('micro plan（native）: LIVE 来自 dev 租约（仅 pid 存活）', async () => {
  const root = makeWorkspace()
  fs.mkdirSync(path.join(root, '.orkit', 'state'), { recursive: true })
  fs.writeFileSync(
    path.join(root, '.orkit', 'state', 'ports.json'),
    JSON.stringify({
      schemaVersion: 1,
      updatedAt: '2026-12-21T00:00:00.000Z',
      ports: {
        'self/master': { port: 5250, pid: process.pid, health: 'running', updatedAt: 'now' },
        'self/admin': { port: 5257, pid: 999999, health: 'running', updatedAt: 'now' },
      },
    }),
  )

  const data = (await microPlanCommand(context(root))).data as MicroPlanData
  const master = data.apps.find(app => app.app === 'self/master')
  const admin = data.apps.find(app => app.app === 'self/admin')
  assert.equal(master?.livePort, 5250)
  assert.equal(master?.plannedPort, 5250)
  // 租约 pid 已退出 → 不算 live
  assert.equal(admin?.livePort, null)
  assert.equal(admin?.plannedPort, 5251)
})

test('micro plan: 没有微前端工程时报 MICRO_APPS_MISSING', async () => {
  const root = tempDir()
  fs.mkdirSync(path.join(root, 'apps', 'server'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'orkit.config.ts'),
    `export default {
      schemaVersion: 1,
      repos: { self: { path: '.' } },
      projects: {
        server: {
          repo: 'self',
          root: 'apps/server',
          kind: 'script',
          inputs: ['server.mjs'],
          outputs: ['dist'],
          tasks: { dev: 'node server.mjs' },
          runtime: { port: { fixed: 9005 }, health: { http: '/' } },
          release: { enabled: false },
        },
      },
    }
`,
  )
  await assert.rejects(
    () => microPlanCommand(context(root)),
    (error: unknown) =>
      error instanceof ConfigError && error.details.some(detail => detail.code === 'MICRO_APPS_MISSING'),
  )
})
