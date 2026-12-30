import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { defaultCommand } from '../src/adapters.ts'
import { loadWorkspace } from '../src/config.ts'
import { ConfigError } from '../src/errors.ts'
import { Logger } from '../src/output.ts'
import { resolveTaskExecution, runTask } from '../src/tasks.ts'
import type { Project, ReleaseDefaults, TaskOverride, Workspace } from '../src/types.ts'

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

function makeProject(root: string, tasks: Partial<Record<string, TaskOverride>> = {}, env: Project['env'] = {}): Project {
  const absRoot = path.join(root, 'app')
  return {
    id: 'app',
    repoId: 'self',
    qualifiedId: 'self/app',
    repoPath: root,
    root: 'app',
    absRoot,
    kind: 'script',
    tags: [],
    dependsOn: [],
    runtimeDependsOn: [],
    inputs: [],
    lockfiles: [],
    outputs: [],
    tasks: tasks as Project['tasks'],
    env,
    release: { enabled: false },
  }
}

function makeWorkspace(root: string, project: Project): Workspace {
  return {
    root,
    configPath: path.join(root, 'orkit.config.ts'),
    configText: '',
    configHash: '',
    manifestHash: '',
    repos: [],
    projects: [project],
    byId: new Map([[project.qualifiedId, project]]),
    versions: {},
    releaseDefaults: RELEASE_DEFAULTS,
    warnings: [],
  }
}

function tempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orkit-tasks-'))
  fs.mkdirSync(path.join(root, 'app'), { recursive: true })
  fs.mkdirSync(path.join(root, 'shared'), { recursive: true })
  return root
}

const NOOP_LOGGER = new Logger({ json: true, verbose: false, quiet: true, color: false })

test('resolveTaskExecution: cwd/env/timeoutMs 覆盖与优先级（options > override > 工程默认）', () => {
  const root = tempRoot()
  const project = makeProject(
    root,
    {
      build: {
        command: { prod: 'echo prod', dev: 'echo dev' },
        cwd: '../shared',
        env: { FOO: 'bar', NUM: 2, FLAG: true, GONE: null },
        timeoutMs: 1234,
      },
    },
    { defaults: { GONE: 'project-default', KEEP: 'keep' } },
  )
  const previous = process.env.GONE
  process.env.GONE = 'from-process'
  try {
    const exec = resolveTaskExecution(project, 'build', {
      profile: 'staging',
      mode: 'prod',
      env: { PORT: '5250', FOO: 'from-options' },
    })
    assert.equal(exec.cwd, path.resolve(root, 'app', '../shared'))
    assert.equal(exec.timeoutMs, 1234)
    assert.equal(exec.env.FOO, 'from-options')
    assert.equal(exec.env.NUM, '2')
    assert.equal(exec.env.FLAG, 'true')
    assert.equal(exec.env.GONE, undefined)
    assert.equal(exec.env.KEEP, 'keep')
    assert.equal(exec.env.PORT, '5250')
    assert.equal(exec.env.ORKIT_MODE, 'prod')
    assert.equal(exec.env.ORKIT_PROFILE, 'staging')
    assert.equal(exec.env.ORKIT_PROJECT, 'self/app')

    // 调用方显式 cwd/timeoutMs 优先（如 snapshot 在仓库根执行）
    const explicit = resolveTaskExecution(project, 'build', { cwd: '/repo-root', timeoutMs: 99 })
    assert.equal(explicit.cwd, '/repo-root')
    assert.equal(explicit.timeoutMs, 99)

    // 无任务覆盖：默认工程根、无 timeout
    const plain = resolveTaskExecution(makeProject(root), 'build', {})
    assert.equal(plain.cwd, path.join(root, 'app'))
    assert.equal(plain.timeoutMs, undefined)
    assert.equal(plain.env.ORKIT_MODE, 'dev')
  } finally {
    if (previous === undefined) {
      delete process.env.GONE
    } else {
      process.env.GONE = previous
    }
  }
})

test('runTask: 任务覆盖的 cwd 与 env 真正生效（子进程实测）', async () => {
  const root = tempRoot()
  const command = `node -e "console.log(process.cwd()); console.log(process.env.FOO, process.env.GONE === undefined ? 'gone' : 'present')"`
  const project = makeProject(
    root,
    {
      build: {
        command,
        cwd: '../shared',
        env: { FOO: 'from-override', GONE: null },
      },
    },
    { defaults: { GONE: 'project-default' } },
  )
  const workspace = makeWorkspace(root, project)

  const record = await runTask(workspace, project, 'build', 'dev', { logger: NOOP_LOGGER, quiet: true })
  assert.equal(record.status, 'succeeded')
  assert.equal(record.exitCode, 0)
  // 时间戳为本地可读时间 `YYYY-MM-DD HH:mm:ss`（不再写 UTC Z，避免“少 8 小时”；无 T/毫秒）
  assert.match(record.startedAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(record.startedAt.includes('T'), false)
  assert.equal(record.startedAt.endsWith('Z'), false)
  assert.ok(Math.abs(new Date(record.startedAt).getTime() - Date.now()) < 60_000)
  assert.ok(record.logFile)
  const log = fs.readFileSync(record.logFile as string, 'utf8')
  assert.ok(log.includes(path.join(root, 'shared')), `日志应包含覆盖后的 cwd: ${log}`)
  assert.ok(log.includes('from-override gone'), `日志应包含覆盖后的 env: ${log}`)
})

test('maven-module 默认命令：build 保持；dev/start 为 spring-boot:run；install 仍无', () => {
  const dir = tempRoot()
  assert.equal(defaultCommand('maven-module', 'build', dir), 'mvn -B -DskipTests package')
  assert.equal(defaultCommand('maven-module', 'dev', dir), 'mvn -B -DskipTests spring-boot:run')
  assert.equal(defaultCommand('maven-module', 'start', dir), 'mvn -B -DskipTests spring-boot:run')
  assert.equal(defaultCommand('maven-module', 'install', dir), null)
  // 其他适配器不受影响
  assert.equal(defaultCommand('vite-app', 'build', dir), 'npm run build')
  assert.equal(defaultCommand('vite-app', 'dev', dir), 'npm run dev')
})

test('任务覆盖校验：command/cwd/env/timeoutMs 非法报 PROJECT_TASKS；合法通过', async () => {
  const buildConfig = (tasks: string): string => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orkit-taskcfg-'))
    fs.mkdirSync(path.join(root, 'app'), { recursive: true })
    fs.writeFileSync(
      path.join(root, 'orkit.config.ts'),
      `export default {
        schemaVersion: 1,
        repos: { self: { path: '.' } },
        projects: {
          app: {
            repo: 'self', root: 'app', kind: 'script', inputs: ['x'], outputs: ['dist'],
            tasks: ${tasks},
          },
        },
      }\n`,
    )
    return root
  }

  await assert.rejects(
    () => loadWorkspace(buildConfig(`{
      build: { command: 123, cwd: '', timeoutMs: 0, env: { A: { nested: true } } },
      dev: { prod: 5 },
    }`)),
    (error: unknown) => {
      if (!(error instanceof ConfigError)) return false
      const messages = error.details.filter(detail => detail.code === 'PROJECT_TASKS').map(detail => `${detail.path} ${detail.message}`)
      assert.ok(messages.some(item => item.includes('command 必须')), messages.join('\n'))
      assert.ok(messages.some(item => item.includes('cwd 必须')), messages.join('\n'))
      assert.ok(messages.some(item => item.includes('timeoutMs 必须')), messages.join('\n'))
      assert.ok(messages.some(item => item.includes('env.A')), messages.join('\n'))
      assert.ok(messages.some(item => item.includes('dev.prod')), messages.join('\n'))
      return true
    },
  )

  // 合法覆盖可加载
  const ok = await loadWorkspace(
    buildConfig(`{
      build: { command: { prod: 'pnpm run build', dev: 'pnpm run build:dev' }, cwd: 'sub', env: { A: 'x', B: 1, C: true, D: null }, timeoutMs: 5000 },
      test: 'node --test',
    }`),
  )
  assert.equal(ok.projects[0]?.qualifiedId, 'self/app')
})
