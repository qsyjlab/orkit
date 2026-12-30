/**
 * 时间工具：orkit 的持久化时间戳与人类输出统一使用**本地时间可读格式** `YYYY-MM-DD HH:mm:ss`
 * （例如 `2026-12-25 14:49:47`，运行环境本地时区），不再写带 `T`、毫秒和 `Z` 的 ISO 字符串。
 *
 * 背景：`Date.toISOString()` 总是 UTC（`Z`），在 UTC+8 会“少 8 小时”；上一版改成
 * `2026-12-25T14:49:47.501+08:00` 虽然准确，但 `T`/毫秒/`+08:00` 不适合直接阅读。
 * 现在统一为人类可读的本地时间，和 `releaseId`（`YYYYMMDD-HHmmss`）一致。
 *
 * - 持久化统一 `YYYY-MM-DD HH:mm:ss`（`toLocalDateTimeString()`）；
 * - 旧数据中的 ISO（含 `…Z` / `+08:00`）仍可被 `new Date()` 正确解析并显示为本地时间；
 * - `status` 的 LAST BUILD 显示本地时间 + 相对时间（`formatRelativeTime()`），表头署名时区（`timezoneLabel()`）。
 */

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

/** 本地时区偏移字符串，如 `+08:00` / `-05:00` / `+00:00`。 */
export function timezoneOffset(date: Date = new Date()): string {
  const minutes = -date.getTimezoneOffset()
  const sign = minutes >= 0 ? '+' : '-'
  const absolute = Math.abs(minutes)
  return `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
}

/** 本地时区标签，如 `UTC+08:00`。 */
export function timezoneLabel(date: Date = new Date()): string {
  return `UTC${timezoneOffset(date)}`
}

/** 解析 ISO/可读时间字符串或 Date 为 Date；无法解析时返回 null。 */
function parseDate(value: string | Date): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  // 兼容旧数据：ISO 8601（…Z / +08:00）与新的 `YYYY-MM-DD HH:mm:ss` 都能解析；
  // 个别环境对空格分隔的形式不识别时，替换为 T 再试一次。
  let date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    date = new Date(value.replace(' ', 'T'))
  }
  return Number.isNaN(date.getTime()) ? null : date
}

/** 本地时间可读格式：`YYYY-MM-DD HH:mm:ss`（无法解析时原样返回）。 */
export function formatLocalDateTime(value: string | Date = new Date()): string {
  const date = parseDate(value)
  if (!date) {
    return String(value)
  }
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

/** 持久化时间戳（`startedAt` / `createdAt` / `updatedAt` / `releasedAt` 等）：本地时间 `YYYY-MM-DD HH:mm:ss`。 */
export function toLocalDateTimeString(date: Date = new Date()): string {
  return formatLocalDateTime(date)
}

/**
 * 相对时间（用于 `status` 的 LAST BUILD）：`刚刚` / `N 分钟前` / `N 小时前` / `N 天前`；
 * 无法解析返回空字符串；未来时间按「刚刚」处理。
 */
export function formatRelativeTime(value: string | Date, nowMs: number = Date.now()): string {
  const date = parseDate(value)
  if (!date) {
    return ''
  }
  const diff = Math.max(0, nowMs - date.getTime())
  if (diff < 60_000) {
    return '刚刚'
  }
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) {
    return `${minutes} 分钟前`
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return `${hours} 小时前`
  }
  return `${Math.floor(hours / 24)} 天前`
}
