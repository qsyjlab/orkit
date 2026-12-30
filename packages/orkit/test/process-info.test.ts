import assert from 'node:assert/strict'
import test from 'node:test'

import { evaluateInstance, sampleProcess } from '../src/process-info.ts'
import type { ProcessInfo } from '../src/process-info.ts'

function info(overrides: Partial<ProcessInfo> = {}): ProcessInfo {
  return {
    alive: true,
    pgid: 1000,
    lstart: 'Mon Dec 22 10:00:00 2026',
    command: 'node server.mjs',
    ...overrides,
  }
}

test('evaluateInstance: pid 为空或进程已退出 → exited', () => {
  assert.equal(evaluateInstance({ pid: null }, info({ alive: false }), false).verdict, 'exited')
  assert.equal(evaluateInstance({ pid: 1234 }, info({ alive: false }), false).verdict, 'exited')
})

test('evaluateInstance: 存活且 lstart/command 一致 → active', () => {
  const check = evaluateInstance(
    { pid: 1234, psLstart: 'Mon Dec 22 10:00:00 2026', psCommand: 'node server.mjs' },
    info(),
    false,
  )
  assert.equal(check.verdict, 'active')
})

test('evaluateInstance: 启动时间不一致（pid 复用） → mismatch', () => {
  const check = evaluateInstance(
    { pid: 1234, psLstart: 'Mon Dec 22 09:00:00 2026', psCommand: 'node server.mjs' },
    info(),
    false,
  )
  assert.equal(check.verdict, 'mismatch')
  assert.match(check.reason ?? '', /启动时间/)
})

test('evaluateInstance: 命令行不一致 → mismatch', () => {
  const check = evaluateInstance(
    { pid: 1234, psLstart: 'Mon Dec 22 10:00:00 2026', psCommand: 'node other.mjs' },
    info(),
    false,
  )
  assert.equal(check.verdict, 'mismatch')
  assert.match(check.reason ?? '', /命令行/)
})

test('evaluateInstance: --force 跳过身份比对，只要求存活', () => {
  const check = evaluateInstance(
    { pid: 1234, psLstart: 'old', psCommand: 'old command' },
    info(),
    true,
  )
  assert.equal(check.verdict, 'active')
})

test('evaluateInstance: 无采样字段的旧记录按存活判定', () => {
  const check = evaluateInstance({ pid: 1234 }, info(), false)
  assert.equal(check.verdict, 'active')
})

test('sampleProcess: 当前进程存活并可采样；不存在的 pid 返回 exited 信息', () => {
  const current = sampleProcess(process.pid)
  assert.equal(current.alive, true)
  // macOS/Linux 的 ps 可用时应拿到命令行；ps 缺失时允许 null
  if (current.lstart !== null) {
    assert.equal(typeof current.command, 'string')
    assert.ok((current.command ?? '').length > 0)
  }

  const dead = sampleProcess(999999)
  assert.equal(dead.alive, false)
  assert.equal(dead.pgid, null)
})
