import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createDevProxies,
  devPort,
  devService,
  devServices,
  isOrkitDev,
  parseDevServices,
} from '../src/dev-helper.ts'

const ENV_JSON = JSON.stringify({
  'self/master': { port: 5250, role: 'master', entryUrl: 'http://127.0.0.1:5250' },
  'self/admin': {
    port: 5253,
    role: 'micro',
    entryPrefix: '/admin',
    entryPath: '/admin-page',
    entryUrl: 'http://127.0.0.1:5250/admin-page',
  },
  'self/storage': { port: 5252, role: 'micro', entryPrefix: '/storage', entryPath: '/storage-page' },
  'self/server': { port: 9005, role: 'service' },
  'self/broken': { port: 'nope' },
})

test('devPort: 读取 PORT / ORKIT_PORT，缺失或非法返回 undefined', () => {
  assert.equal(devPort({ PORT: '5250' } as NodeJS.ProcessEnv), 5250)
  assert.equal(devPort({ ORKIT_PORT: '5251' } as NodeJS.ProcessEnv), 5251)
  assert.equal(devPort({} as NodeJS.ProcessEnv), undefined)
  assert.equal(devPort({ PORT: 'abc' } as NodeJS.ProcessEnv), undefined)
  assert.equal(devPort({ PORT: '70000' } as NodeJS.ProcessEnv), undefined)
  assert.equal(devPort({ PORT: '0' } as NodeJS.ProcessEnv), undefined)
})

test('parseDevServices: 缺失/损坏/非对象返回空数组', () => {
  assert.deepEqual(parseDevServices(undefined), [])
  assert.deepEqual(parseDevServices(''), [])
  assert.deepEqual(parseDevServices('{ broken'), [])
  assert.deepEqual(parseDevServices('[]'), [])
  assert.deepEqual(parseDevServices('"text"'), [])
})

test('parseDevServices: 解析合法条目、忽略非法条目、缺省 role 为 service', () => {
  const services = parseDevServices(ENV_JSON)
  assert.deepEqual(
    services.map(service => service.projectId),
    ['self/master', 'self/admin', 'self/storage', 'self/server'],
  )
  const admin = services.find(service => service.projectId === 'self/admin')
  assert.deepEqual(admin, {
    projectId: 'self/admin',
    port: 5253,
    role: 'micro',
    entryPrefix: '/admin',
    entryPath: '/admin-page',
    entryUrl: 'http://127.0.0.1:5250/admin-page',
  })
  const legacy = parseDevServices(JSON.stringify({ 'self/plain': { port: 8080 } }))
  assert.equal(legacy[0]?.role, 'service')
  assert.equal(legacy[0]?.entryPrefix, null)
})

test('devService: 全限定 id / 短名 / 角色查找', () => {
  const services = parseDevServices(ENV_JSON)
  assert.equal(devService('self/admin', services)?.port, 5253)
  assert.equal(devService('admin', services)?.port, 5253)
  assert.equal(devService('master', services)?.projectId, 'self/master')
  assert.equal(devService('micro', services)?.projectId, 'self/admin')
  assert.equal(devService('nope', services), undefined)
})

test('createDevProxies: 只为 role=micro 且有 entryPrefix 的工程生成代理', () => {
  const services = parseDevServices(ENV_JSON)
  const proxies = createDevProxies(services)
  assert.deepEqual(Object.keys(proxies), ['/admin', '/storage'])
  assert.deepEqual(proxies['/admin'], { target: 'http://127.0.0.1:5253', changeOrigin: true, ws: true })
  assert.deepEqual(proxies['/storage'], { target: 'http://127.0.0.1:5252', changeOrigin: true, ws: true })

  const custom = createDevProxies(services, { changeOrigin: false, ws: false })
  assert.equal(custom['/admin']?.changeOrigin, false)
  assert.equal(custom['/admin']?.ws, false)
})

test('createDevProxies: 空服务列表返回空对象', () => {
  assert.deepEqual(createDevProxies([]), {})
})

test('isOrkitDev: 依据 ORKIT_SERVICES 判断', () => {
  assert.equal(isOrkitDev({ ORKIT_SERVICES: '{}' } as NodeJS.ProcessEnv), true)
  assert.equal(isOrkitDev({} as NodeJS.ProcessEnv), false)
})

test('devServices: 读取 process.env.ORKIT_SERVICES', () => {
  const previous = process.env.ORKIT_SERVICES
  process.env.ORKIT_SERVICES = ENV_JSON
  try {
    assert.equal(devServices().length, 4)
  } finally {
    if (previous === undefined) {
      delete process.env.ORKIT_SERVICES
    } else {
      process.env.ORKIT_SERVICES = previous
    }
  }
})
