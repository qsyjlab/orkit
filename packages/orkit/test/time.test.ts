import assert from 'node:assert/strict'
import test from 'node:test'

import {
  formatLocalDateTime,
  formatRelativeTime,
  timezoneLabel,
  timezoneOffset,
  toLocalDateTimeString,
} from '../src/time.ts'

function localParts(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

test('toLocalDateTimeString: 本地可读格式 YYYY-MM-DD HH:mm:ss（无 T / 毫秒 / Z）', () => {
  const date = new Date(2026, 11, 25, 14, 49, 47, 501)
  const text = toLocalDateTimeString(date)
  assert.equal(text, '2026-12-25 14:49:47')
  assert.equal(text.includes('T'), false)
  assert.equal(text.endsWith('Z'), false)
  // 精确到秒（毫秒不写入可读串）；可被 Date 解析回同一秒的本地时间
  assert.equal(new Date(text).getTime(), new Date(2026, 11, 25, 14, 49, 47).getTime())
})

test('timezoneOffset / timezoneLabel: 与 Date.getTimezoneOffset 一致，格式 ±HH:MM / UTC±HH:MM', () => {
  const date = new Date(2026, 0, 1)
  const offset = timezoneOffset(date)
  assert.match(offset, /^[+-]\d{2}:\d{2}$/)
  assert.equal(timezoneLabel(date), `UTC${offset}`)
  const minutes = -date.getTimezoneOffset()
  const [hours, mins] = offset.slice(1).split(':').map(Number)
  assert.equal(offset[0], minutes >= 0 ? '+' : '-')
  assert.equal(hours * 60 + mins, Math.abs(minutes))
})

test('formatLocalDateTime: 支持 Date / 新格式串 / 旧 UTC Z 串（转本地显示）；非法输入原样返回', () => {
  const date = new Date(2026, 11, 25, 14, 49, 47, 501)
  assert.equal(formatLocalDateTime(date), '2026-12-25 14:49:47')
  assert.equal(formatLocalDateTime(toLocalDateTimeString(date)), '2026-12-25 14:49:47')
  // 旧数据（UTC Z / 带偏移）仍能读并换算成本地时间
  const utc = '2026-12-25T06:49:47.501Z'
  assert.equal(formatLocalDateTime(utc), localParts(new Date(utc)))
  const offsetIso = '2026-12-25T14:49:47.501+08:00'
  assert.equal(formatLocalDateTime(offsetIso), localParts(new Date(offsetIso)))
  assert.equal(formatLocalDateTime('not-a-date'), 'not-a-date')
})

test('formatRelativeTime: 刚刚 / N 分钟前 / N 小时前 / N 天前；非法输入为空', () => {
  const now = new Date(2026, 11, 25, 15, 0, 0).getTime()
  assert.equal(formatRelativeTime(new Date(now - 30_000), now), '刚刚')
  assert.equal(formatRelativeTime(new Date(now - 5 * 60_000), now), '5 分钟前')
  assert.equal(formatRelativeTime(new Date(now - 3 * 3600_000), now), '3 小时前')
  assert.equal(formatRelativeTime(new Date(now - 2 * 86400_000), now), '2 天前')
  // 未来时间（时钟偏差）按刚刚
  assert.equal(formatRelativeTime(new Date(now + 60_000), now), '刚刚')
  assert.equal(formatRelativeTime('not-a-date', now), '')
  // 新格式字符串也能被相对时间解析
  assert.equal(formatRelativeTime(toLocalDateTimeString(new Date(now - 10 * 60_000)), now), '10 分钟前')
})

test('toLocalDateTimeString: 默认参数 = 当前时间；格式固定为 19 字符可读串', () => {
  const before = Date.now()
  const text = toLocalDateTimeString()
  const after = Date.now()
  assert.match(text, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(text.length, 19)
  const parsed = new Date(text).getTime()
  assert.ok(parsed >= before - 1000 && parsed <= after + 1000)
})
