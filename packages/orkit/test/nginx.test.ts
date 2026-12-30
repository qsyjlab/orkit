import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { nginxCommand } from '../src/commands/nginx.ts'
import { loadWorkspace } from '../src/config.ts'
import { renderNginxConf } from '../src/deploy/nginx.ts'
import { ConfigError } from '../src/errors.ts'
import { Logger } from '../src/output.ts'
import type { CommandContext } from '../src/context.ts'

const CONFIG = `export default {
  schemaVersion: 1,
  repos: { self: { path: '.' } },
  release: { layout: 'versioned' },
  nginx: {
    webRoot: '/srv/app/web',
    listen: 8080,
    serverName: 'example.test',
    apiUpstream: 'http://127.0.0.1:9005',
    apiPrefix: '/api',
    directProxyPrefixes: ['/assets', '/actuator'],
    clientMaxBodySize: '100m',
    proxyReadTimeoutSeconds: 600,
    websocketRoutes: [
      { path: '/ws/collab/', upstream: 'http://127.0.0.1:9012', stripPrefix: true },
      { path: '/ws/raw/', upstream: 'http://127.0.0.1:9011', stripPrefix: false, readTimeoutSeconds: 60, accessLog: true },
    ],
  },
  projects: {
    master: {
      repo: 'self', root: 'apps/master', kind: 'script', inputs: ['x'], outputs: ['dist'],
      tasks: { dev: 'node server.mjs' },
      runtime: { role: 'master', webDir: 'master-web', port: { preferred: 5250 } },
    },
    admin: {
      repo: 'self', root: 'apps/admin', kind: 'script', inputs: ['x'], outputs: ['dist'],
      tasks: { dev: 'node server.mjs' },
      runtime: { role: 'micro', entryPrefix: '/admin', entryPath: '/admin', webDir: 'admin-web', port: { preferred: 5251 } },
    },
    file: {
      repo: 'self', root: 'apps/file', kind: 'script', inputs: ['x'], outputs: ['dist'],
      tasks: { dev: 'node server.mjs' },
      runtime: { role: 'micro', entryPrefix: '/storage', entryPath: '/storage', webDir: 'storage-web', port: { preferred: 5252 } },
    },
    raw: {
      repo: 'self', root: 'apps/raw', kind: 'script', inputs: ['x'], outputs: ['dist'],
      tasks: { dev: 'node server.mjs' },
      runtime: { role: 'micro', entryPrefix: '/raw', entryPath: '/raw', port: { preferred: 5253 } },
    },
  },
}
`

function writeWorkspace(config: string = CONFIG): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-nginx-'))
  for (const app of ['master', 'admin', 'file', 'raw']) {
    fs.mkdirSync(path.join(root, 'apps', app), { recursive: true })
  }
  fs.writeFileSync(path.join(root, 'orkit.config.ts'), config)
  return root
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

test('renderNginxConf: versioned 布局——基座/微应用/API/WebSocket 全量渲染', async () => {
  const workspace = await loadWorkspace(writeWorkspace())
  const conf = renderNginxConf(workspace, { generatedAt: '2026-01-01T00:00:00.000Z' })

  assert.match(conf, /^# 由 orkit nginx 自动生成于 2026-01-01T00:00:00\.000Z/)
  assert.match(conf, /# 布局: versioned/)
  assert.match(conf, /    listen 8080;\n    server_name example\.test;/)
  // API
  assert.ok(conf.includes('    client_max_body_size 100m;'))
  assert.ok(conf.includes('    location ^~ /api/ {') && conf.includes('        proxy_pass http://127.0.0.1:9005/;'))
  assert.ok(conf.includes('location ^~ /assets/ {') && conf.includes('location ^~ /actuator/ {'))
  assert.ok(conf.includes('        proxy_read_timeout 600s;'))
  // WebSocket：stripPrefix=true → proxy_pass 带尾斜杠 + 默认 read timeout 3600 + access_log off
  const ws1 = conf.slice(conf.indexOf('location ^~ /ws/collab/ {'), conf.indexOf('location ^~ /ws/collab/ {') + 900)
  assert.ok(ws1.includes('        proxy_pass http://127.0.0.1:9012/;'))
  assert.ok(ws1.includes('        proxy_set_header Upgrade $http_upgrade;'))
  assert.ok(ws1.includes('        proxy_set_header Connection "upgrade";'))
  assert.ok(ws1.includes('        proxy_read_timeout 3600s;'))
  assert.ok(ws1.includes('        access_log off;'))
  // WebSocket：stripPrefix=false → 保留路径（无尾斜杠）+ 自定义超时 + accessLog=true 不写 access_log off
  const ws2Start = conf.indexOf('location ^~ /ws/raw/ {')
  const ws2 = conf.slice(ws2Start, conf.indexOf('    }', ws2Start))
  assert.ok(ws2.includes('        proxy_pass http://127.0.0.1:9011;'))
  assert.ok(ws2.includes('        proxy_read_timeout 60s;'))
  assert.equal(ws2.includes('access_log off;'), false)

  // 基座
  assert.ok(conf.includes('    root /srv/app/web/master-web/current;'))
  assert.ok(conf.includes('        try_files $uri $uri/ /index.html;'))
  assert.ok(conf.includes('        add_header Cache-Control "no-cache";'))
  // 微应用
  assert.ok(conf.includes('    location ^~ /admin/ {'))
  assert.ok(conf.includes('        alias /srv/app/web/admin-web/current/;'))
  assert.ok(conf.includes('        try_files $uri $uri/ /admin/index.html;'))
  assert.ok(conf.includes('        alias /srv/app/web/admin-web/current/index.html;'))
  assert.ok(conf.includes('    location ^~ /storage/ {'))
  assert.ok(conf.includes('        alias /srv/app/web/storage-web/current/;'))
  // 未配置 webDir 的微应用被跳过并给出 NOTE
  assert.ok(conf.includes('# NOTE: 微应用 "raw" 未配置 runtime.webDir，已跳过其 location 规则'))
  assert.equal(conf.includes('location ^~ /raw/ {'), false)
  // 静态资源长缓存
  assert.ok(conf.includes('location ~* \\.(?:js|css|woff2?|ttf|png|jpe?g|gif|svg|ico|webp)$ {'))
})

test('renderNginxConf: flat 布局不带 current；CLI 参数可覆盖 webRoot/listen/serverName', async () => {
  const workspace = await loadWorkspace(writeWorkspace())
  const flat = renderNginxConf(workspace, { layout: 'flat' })
  assert.ok(flat.includes('# 布局: flat'))
  assert.ok(flat.includes('    root /srv/app/web/master-web;'))
  assert.ok(flat.includes('        alias /srv/app/web/admin-web/;'))
  assert.ok(flat.includes('        alias /srv/app/web/admin-web/index.html;'))
  assert.equal(flat.includes('/current'), false)

  const override = renderNginxConf(workspace, {
    layout: 'versioned',
    webRoot: '/other/web/',
    listen: 80,
    serverName: 'override.test',
  })
  assert.ok(override.includes('    listen 80;'))
  assert.ok(override.includes('    server_name override.test;'))
  assert.ok(override.includes('    root /other/web/master-web/current;'))
  assert.ok(override.includes('        alias /other/web/admin-web/current/;'))
})

test('renderNginxConf: 基座未配置 webDir 用工程 id 并给出 NOTE；无 master 报 MICRO_MASTER_MISSING', async () => {
  const noWebDir = CONFIG.replace("role: 'master', webDir: 'master-web', ", "role: 'master', ")
  const workspace = await loadWorkspace(writeWorkspace(noWebDir))
  const conf = renderNginxConf(workspace, {})
  assert.ok(conf.includes('# NOTE: 基座工程 "master" 未配置 runtime.webDir，已用工程 id "master" 作为目录名'))
  assert.ok(conf.includes('    root /srv/app/web/master/current;'))

  const onlyService = `export default {
    schemaVersion: 1, repos: { self: { path: '.' } },
    nginx: { webRoot: '/srv/web' },
    projects: { master: { repo: 'self', root: 'apps/master', kind: 'script', inputs: ['x'], outputs: ['dist'], tasks: { dev: 'node server.mjs' }, runtime: { port: { fixed: 9005 } } } },
  }`
  const workspace2 = await loadWorkspace(writeWorkspace(onlyService))
  assert.throws(
    () => renderNginxConf(workspace2, {}),
    (error: unknown) => error instanceof ConfigError && error.details.some(detail => detail.code === 'MICRO_MASTER_MISSING'),
  )
})

test('nginxCommand: 默认写出 deploy/nginx.conf；--out 可改路径；--web-root 覆盖配置', async () => {
  const root = writeWorkspace()
  const result = await nginxCommand(context(root), { stdout: false })
  assert.equal(result.ok, true)
  const outFile = path.join(root, 'deploy', 'nginx.conf')
  assert.equal(fs.existsSync(outFile), true)
  const conf = fs.readFileSync(outFile, 'utf8')
  assert.ok(conf.includes('    root /srv/app/web/master-web/current;'))
  const data = result.data as { out: string; layout: string; microApps: number }
  assert.equal(data.out, 'deploy/nginx.conf')
  assert.equal(data.layout, 'versioned')
  assert.equal(data.microApps, 3)

  const custom = await nginxCommand(context(root), { stdout: false, out: 'ops/site.conf', webRoot: '/data/web', listen: 8000, serverName: 'custom.test' })
  assert.equal(custom.ok, true)
  const customConf = fs.readFileSync(path.join(root, 'ops', 'site.conf'), 'utf8')
  assert.ok(customConf.includes('    listen 8000;'))
  assert.ok(customConf.includes('    server_name custom.test;'))
  assert.ok(customConf.includes('    root /data/web/master-web/current;'))
})

test('nginxCommand: 缺少 webRoot 报 NGINX_CONFIG；非法 nginx 配置在加载期报错', async () => {
  const noRoot = `export default {
    schemaVersion: 1, repos: { self: { path: '.' } },
    projects: { master: { repo: 'self', root: 'apps/master', kind: 'script', inputs: ['x'], outputs: ['dist'], tasks: { dev: 'node server.mjs' }, runtime: { role: 'master', webDir: 'master-web', port: { preferred: 5250 } } } },
  }`
  const root = writeWorkspace(noRoot)
  await assert.rejects(
    () => nginxCommand(context(root), { stdout: false }),
    (error: unknown) => error instanceof ConfigError && error.details.some(detail => detail.code === 'NGINX_CONFIG'),
  )

  const badListen = CONFIG.replace('listen: 8080,', 'listen: 70000,')
  const root2 = writeWorkspace(badListen)
  await assert.rejects(
    () => loadWorkspace(root2),
    (error: unknown) => error instanceof ConfigError && error.details.some(detail => detail.code === 'NGINX_CONFIG'),
  )

  const badRoute = CONFIG.replace("{ path: '/ws/raw/', upstream: 'http://127.0.0.1:9011', stripPrefix: false, readTimeoutSeconds: 60, accessLog: true }", "{ path: '/ws/raw/' }")
  const root3 = writeWorkspace(badRoute)
  await assert.rejects(
    () => loadWorkspace(root3),
    (error: unknown) => error instanceof ConfigError && error.details.some(detail => detail.code === 'NGINX_CONFIG'),
  )

  const unknownKey = CONFIG.replace("serverName: 'example.test',", "serverName: 'example.test',\n    bogus: 1,")
  const root4 = writeWorkspace(unknownKey)
  await assert.rejects(
    () => loadWorkspace(root4),
    (error: unknown) => error instanceof ConfigError && error.details.some(detail => detail.code === 'UNKNOWN_FIELD'),
  )
})
