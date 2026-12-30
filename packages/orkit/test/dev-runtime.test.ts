import assert from 'node:assert/strict'
import test from 'node:test'

import {
  allocatePorts,
  buildDevServices,
  buildEntryAddress,
  detectPortConflict,
} from '../src/dev-runtime.ts'
import { parseDevServices } from '../src/dev-helper.ts'
import { ExecutionError } from '../src/errors.ts'
import type { Project, ReleaseDefaults, Workspace } from '../src/types.ts'

function makeProject(id: string, overrides: Partial<Project> = {}): Project {
  return {
    id,
    repoId: 'self',
    qualifiedId: `self/${id}`,
    repoPath: '/repo',
    root: `apps/${id}`,
    absRoot: `/repo/apps/${id}`,
    kind: 'script',
    tags: [],
    dependsOn: [],
    runtimeDependsOn: [],
    inputs: [],
    lockfiles: [],
    outputs: [],
    tasks: {},
    env: {},
    release: { enabled: false },
    ...overrides,
  } as Project
}

const RELEASE_DEFAULTS: ReleaseDefaults = {
  layout: 'versioned',
  outDir: 'release',
  devOutDir: 'release-dev',
  modeDirs: {},
  keep: 5,
  strategy: 'project',
  packOutDir: 'release/packages',
  hooks: {},
}

function makeWorkspace(projects: Project[]): Workspace {
  return {
    root: '/repo',
    configPath: '/repo/orkit.config.ts',
    configText: '',
    configHash: '',
    manifestHash: '',
    repos: [],
    projects,
    byId: new Map(projects.map(project => [project.qualifiedId, project])),
    versions: {},
    releaseDefaults: RELEASE_DEFAULTS,
    warnings: [],
  }
}

/** 注入式探测：occupied 中的端口视为被占用，其余空闲 */
function probeWith(occupied: number[]): (port: number) => Promise<boolean> {
  const taken = new Set(occupied)
  return async (port: number) => !taken.has(port)
}

// ---------------------------------------------------------------------------
// 端口分配
// ---------------------------------------------------------------------------

test('allocatePorts: fixed 空闲时保留；被占抛 PORT_CONFLICT（不自动顺延）', async () => {
  const server = makeProject('server', { runtime: { port: { fixed: 9005 } } })
  const ok = await allocatePorts([server], { probe: probeWith([]) })
  assert.deepEqual(ok.get('self/server'), { projectId: 'self/server', port: 9005, source: 'fixed', preferred: 9005 })

  await assert.rejects(
    () => allocatePorts([server], { probe: probeWith([9005]) }),
    (error: unknown) => error instanceof ExecutionError && error.code === 'PORT_CONFLICT',
  )
})

test('allocatePorts: preferred 两阶段——被占的顺延，不挤走其他工程的首选', async () => {
  const master = makeProject('master', { runtime: { role: 'master', port: { preferred: 5250 } } })
  const admin = makeProject('admin', { runtime: { role: 'micro', port: { preferred: 5251 } } })
  const storage = makeProject('storage', { runtime: { role: 'micro', port: { preferred: 5252 } } })

  const result = await allocatePorts([admin, storage, master], { probe: probeWith([5251]) })
  assert.equal(result.get('self/master')?.port, 5250)
  assert.equal(result.get('self/storage')?.port, 5252)
  assert.equal(result.get('self/admin')?.port, 5253)
  assert.equal(result.get('self/admin')?.source, 'preferred')
})

test('allocatePorts: 同一首选值冲突时 master 优先，微应用顺延', async () => {
  const master = makeProject('master', { runtime: { role: 'master', port: { preferred: 5300 } } })
  const admin = makeProject('admin', { runtime: { role: 'micro', port: { preferred: 5300 } } })
  const result = await allocatePorts([admin, master], { probe: probeWith([]) })
  assert.equal(result.get('self/master')?.port, 5300)
  assert.equal(result.get('self/admin')?.port, 5301)
})

test('allocatePorts: fixed 端口先保留，preferred 顺延扫描不会占用它', async () => {
  const server = makeProject('server', { runtime: { port: { fixed: 9005 } } })
  const web = makeProject('web', { runtime: { port: { preferred: 9005 } } })
  const result = await allocatePorts([web, server], { probe: probeWith([]) })
  assert.equal(result.get('self/server')?.port, 9005)
  assert.equal(result.get('self/web')?.port, 9006)
})

test('allocatePorts: range 取区间内第一个空闲；耗尽抛 PORT_EXHAUSTED', async () => {
  const only = makeProject('only', { runtime: { port: { range: [5350, 5352] } } })
  const got = await allocatePorts([only], { probe: probeWith([5350, 5351]) })
  assert.equal(got.get('self/only')?.port, 5352)
  assert.equal(got.get('self/only')?.source, 'range')

  await assert.rejects(
    () => allocatePorts([only], { probe: probeWith([5350, 5351, 5352]) }),
    (error: unknown) => error instanceof ExecutionError && error.code === 'PORT_EXHAUSTED',
  )
})

test('allocatePorts: preferred 顺延范围耗尽抛 PORT_EXHAUSTED', async () => {
  const web = makeProject('web', { runtime: { port: { preferred: 5400 } } })
  // 占满 preferred 本身 + 其后的 100 个（preferred 顺延跨度 100）
  const full: number[] = []
  for (let port = 5400; port <= 5500; port += 1) {
    full.push(port)
  }
  await assert.rejects(
    () => allocatePorts([web], { probe: probeWith(full) }),
    (error: unknown) => error instanceof ExecutionError && error.code === 'PORT_EXHAUSTED',
  )
})

test('allocatePorts: reserved 保留 fixed 工程（重试场景不重新探测）', async () => {
  const server = makeProject('server', { runtime: { port: { fixed: 9005 } } })
  const web = makeProject('web', { runtime: { port: { preferred: 5250 } } })
  const reserved = new Map<string, number>([['self/server', 9005]])
  // probe 认为 9005 被占（模拟保留中的端口已被自己占用），reserved 不应触发探测
  const result = await allocatePorts([server, web], { probe: probeWith([9005]), reserved })
  assert.equal(result.get('self/server')?.port, 9005)
  assert.equal(result.get('self/server')?.source, 'fixed')
  assert.equal(result.get('self/web')?.port, 5250)
})

test('allocatePorts: 未声明端口/无 runtime 的工程不分配', async () => {
  const noPort = makeProject('lib', { runtime: { health: { http: '/' } } })
  const plain = makeProject('plain')
  const result = await allocatePorts([noPort, plain], { probe: probeWith([]) })
  assert.equal(result.size, 0)
})

// ---------------------------------------------------------------------------
// ORKIT_SERVICES
// ---------------------------------------------------------------------------

test('buildDevServices: 角色/入口/环境变量映射（微应用入口 = 基座端口 + entryPath）', () => {
  const master = makeProject('master', { runtime: { role: 'master', port: { preferred: 5250 }, webDir: 'master' } })
  const admin = makeProject('admin', {
    runtime: {
      role: 'micro',
      port: { preferred: 5251 },
      entryPrefix: '/admin',
      entryPath: '/admin-page',
      entryProject: 'master',
      webDir: 'admin',
    },
  })
  const server = makeProject('server', { runtime: { port: { fixed: 9005 }, basePath: '/api' } })
  const workspace = makeWorkspace([master, admin, server])
  const assignments = new Map([
    ['self/master', { projectId: 'self/master', port: 5250, source: 'preferred' as const, preferred: 5250 }],
    ['self/admin', { projectId: 'self/admin', port: 5253, source: 'preferred' as const, preferred: 5251 }],
    ['self/server', { projectId: 'self/server', port: 9005, source: 'fixed' as const, preferred: 9005 }],
  ])

  const built = buildDevServices(workspace, assignments, [master, admin, server])
  assert.deepEqual(built.env, {
    'self/master': { port: 5250, role: 'master', entryUrl: 'http://127.0.0.1:5250' },
    'self/admin': {
      port: 5253,
      role: 'micro',
      entryPrefix: '/admin',
      entryPath: '/admin-page',
      entryUrl: 'http://127.0.0.1:5250/admin-page',
    },
    'self/server': { port: 9005, role: 'service', entryUrl: 'http://127.0.0.1:9005/api' },
  })
  assert.deepEqual(parseDevServices(built.envJson), built.services)
  assert.equal(built.services.find(service => service.projectId === 'self/admin')?.role, 'micro')
})

// ---------------------------------------------------------------------------
// 启动期端口冲突判定
// ---------------------------------------------------------------------------

test('detectPortConflict: 端口被本进程组之外的进程监听 → 冲突', () => {
  assert.equal(
    detectPortConflict({ allocatedPort: 5251, childPgid: 1000, listenerPid: 2000, listenerPgid: 2000, stderrTail: '' }),
    true,
  )
})

test('detectPortConflict: 监听者属于本进程组（自己的应用）且无错误文本 → 非冲突', () => {
  assert.equal(
    detectPortConflict({ allocatedPort: 5251, childPgid: 1000, listenerPid: 1001, listenerPgid: 1000, stderrTail: '' }),
    false,
  )
})

test('detectPortConflict: 输出含 EADDRINUSE / already in use / BindException → 冲突', () => {
  const base = { allocatedPort: 5251, childPgid: 1000, listenerPid: null, listenerPgid: null }
  assert.equal(detectPortConflict({ ...base, stderrTail: 'Error: listen EADDRINUSE: address already in use :::5251' }), true)
  assert.equal(detectPortConflict({ ...base, stderrTail: 'Error: Port 5251 is already in use' }), true)
  assert.equal(detectPortConflict({ ...base, stderrTail: 'java.net.BindException: Address already in use' }), true)
  assert.equal(detectPortConflict({ ...base, stderrTail: 'SyntaxError: unexpected token' }), false)
})

test('detectPortConflict: 端口空闲且无错误特征 → 非端口冲突', () => {
  assert.equal(
    detectPortConflict({ allocatedPort: 5251, childPgid: 1000, listenerPid: null, listenerPgid: null, stderrTail: 'app crashed' }),
    false,
  )
})

// ---------------------------------------------------------------------------
// 浏览器入口地址（地址表）
// ---------------------------------------------------------------------------

test('buildEntryAddress: master 使用自身端口 + basePath', () => {
  const master = makeProject('master', { runtime: { role: 'master', port: { preferred: 5175 }, basePath: '/' } })
  const address = buildEntryAddress(makeWorkspace([master]), master, () => 5175)
  assert.equal(address.url, 'http://127.0.0.1:5175/')
  assert.equal(address.entryProject, null)
})

test('buildEntryAddress: 普通服务使用自身端口', () => {
  const server = makeProject('server', { runtime: { port: { fixed: 9005 } } })
  const address = buildEntryAddress(makeWorkspace([server]), server, () => 9005)
  assert.equal(address.url, 'http://127.0.0.1:9005')
})

test('buildEntryAddress: 微应用使用入口工程端口 + entryPath（不是直连端口）', () => {
  const master = makeProject('master', { runtime: { role: 'master', port: { preferred: 5175 } } })
  const admin = makeProject('admin', {
    runtime: {
      role: 'micro',
      port: { preferred: 5188 },
      entryPrefix: '/admin',
      entryPath: '/admin-page',
      entryProject: 'master',
    },
  })
  const workspace = makeWorkspace([master, admin])
  const portOf = (target: Project): number | null => (target.qualifiedId === 'self/master' ? 5175 : 5188)
  const address = buildEntryAddress(workspace, admin, portOf)
  assert.equal(address.url, 'http://127.0.0.1:5175/admin-page')
  assert.equal(address.entryProject?.qualifiedId, 'self/master')
})

test('buildEntryAddress: 入口工程未分配端口时给出 ENTRY_PORT_UNAVAILABLE', () => {
  const master = makeProject('master', { runtime: { role: 'master' } })
  const admin = makeProject('admin', {
    runtime: { role: 'micro', entryPrefix: '/admin', entryPath: '/admin-page', entryProject: 'master' },
  })
  const address = buildEntryAddress(makeWorkspace([master, admin]), admin, () => null)
  assert.equal(address.url, null)
  assert.equal(address.reason, 'ENTRY_PORT_UNAVAILABLE')
  assert.equal(address.entryProject?.qualifiedId, 'self/master')
})

test('buildEntryAddress: 找不到 master 时给出 ENTRY_PROJECT_MISSING', () => {
  const admin = makeProject('admin', {
    runtime: { role: 'micro', entryPrefix: '/admin', entryPath: '/admin-page' },
  })
  const address = buildEntryAddress(makeWorkspace([admin]), admin, () => 5188)
  assert.equal(address.url, null)
  assert.equal(address.reason, 'ENTRY_PROJECT_MISSING')
})
