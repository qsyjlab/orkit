/**
 * 发布交互（TTY）辅助：版本升级选择与破坏性确认。
 *
 * 仅在「真实终端 + 非 --json + 非 --no-prompt + 非 CI 环境」下启用；使用 Node 内置 readline/promises，
 * 不引入第三方依赖。核心解析/渲染为纯函数，便于单测；实际 I/O 通过 PromptIO 注入。
 */
import readline from 'node:readline'
import readlinePromises from 'node:readline/promises'
import { stdin as input, stdout as output } from 'node:process'

import { bumpVersion } from './version.ts'
import type { CommandContext, CommandResult } from './context.ts'

export type ReleaseVersionChoice = 'patch' | 'minor' | 'major' | 'current' | 'pack' | 'cancel'

export interface ReleaseVersionItem {
  /** 展示名称（工程全限定 id，或模块键 + 工程 id） */
  label: string
  /** 当前版本；null 表示未声明 */
  version: string | null
  /** project 策略：release.version 固定，不能自动升级 */
  pinned?: boolean
}

export interface SelectOption {
  /** 展示文案（不含序号/光标） */
  label: string
  /** 返回值 */
  value: string
}

export interface PromptIO {
  write(text: string): void
  question(query: string): Promise<string>
  close(): void
  /**
   * 真实 TTY 的键盘选择：↑/↓（或 j/k）移动高亮，Enter 确认，数字 1-6 直接选，q/Esc 取消。
   * 返回选中项的 value；取消返回 null。非 TTY 或测试用的 fake IO 可不提供（回退为 question 文本问答）。
   */
  select?(options: SelectOption[], opts?: { initialIndex?: number }): Promise<string | null>
  /**
   * 真实 TTY 的逐模块版本矩阵选择：↑/↓ 选模块，1 patch / 2 minor / 3 major / 0 不升，p 仅打包，Enter 确认，q 取消。
   * 返回 action + 与 items 同序的 levels。非 TTY 的 fake IO 可不提供（askReleasePlan 会回退文本问答）。
   */
  matrix?(items: ReleaseVersionItem[], opts?: { initialLevels?: ReleaseVersionLevel[] }): Promise<ReleasePlanSelection>
}

export type ReleaseVersionLevel = 'none' | 'patch' | 'minor' | 'major'

export interface ReleasePlanSelection {
  /** release = 继续发布（levels 控制升级）；pack = 仅打包；cancel = 取消 */
  action: 'release' | 'pack' | 'cancel'
  /** 与 items 同序的每项升级级别；action !== 'release' 时全为 'none' */
  levels: ReleaseVersionLevel[]
}

/** 计算某版本在指定升级级别下的目标版本（none / 无版本返回 null）。 */
export function versionLevelTarget(version: string | null, level: ReleaseVersionLevel): string | null {
  if (!version || level === 'none') {
    return null
  }
  try {
    return bumpVersion(version, level)
  } catch {
    return null
  }
}

/** 在选项列表中循环移动下标（用于 ↑/↓）。 */
export function nextSelectIndex(current: number, delta: number, count: number): number {
  if (count <= 0) {
    return 0
  }
  return (((current + delta) % count) + count) % count
}

/** 是否允许交互：真实 TTY、非 --json、未传 --no-prompt、非 CI 环境。 */
export function canPrompt(context: { json: boolean }, options: { noPrompt?: boolean } = {}): boolean {
  if (context.json || options.noPrompt || process.env.CI) {
    return false
  }
  return Boolean(process.stdin.isTTY && process.stdout.isTTY)
}

export function createCliPromptIO(): PromptIO {
  let rl: readlinePromises.Interface | undefined
  return {
    write: text => {
      output.write(text)
    },
    question: query => {
      rl ??= readlinePromises.createInterface({ input, output })
      return rl.question(query)
    },
    select: (options, opts) => selectTerminalOption(options, opts),
    matrix: (items, opts) => selectVersionMatrix(items, opts),
    close: () => {
      rl?.close()
      rl = undefined
    },
  }
}

/**
 * 真正的终端交互选择器（raw mode 键盘事件）：
 * - 当前项用 `❯` + 反显高亮；↑/↓ 或 j/k 循环移动；
 * - Enter 确认当前高亮项；数字 1-N 直接选中；q / Esc / Ctrl+C 取消（返回 null）；
 * - 结束后还原 raw mode、移除监听、清除选项块并打印 `已选择：<label>`（取消打印 `已取消`）。
 */
export function selectTerminalOption(
  options: SelectOption[],
  opts: { initialIndex?: number } = {},
): Promise<string | null> {
  if (options.length === 0) {
    return Promise.resolve(null)
  }
  if (!input.isTTY || !output.isTTY) {
    return Promise.resolve(null)
  }
  return new Promise<string | null>(resolve => {
    readline.emitKeypressEvents(input)
    const previousRaw = Boolean((input as { isRaw?: boolean }).isRaw)
    if (typeof input.setRawMode === 'function') {
      input.setRawMode(true)
    }
    input.resume()

    const count = options.length
    let index = Math.max(0, Math.min(count - 1, opts.initialIndex ?? 0))
    let closed = false

    const line = (i: number): string => {
      const text = `${i === index ? '❯' : ' '} ${i + 1}) ${options[i].label}`
      return i === index ? `\x1b[7m${text}\x1b[0m` : text
    }
    const writeBlock = (): void => {
      for (let i = 0; i < count; i++) {
        output.write(`\x1b[2K${line(i)}${i < count - 1 ? '\n' : ''}`)
      }
    }

    // 在提示文本下方画选项块；光标停在最后一项末尾
    output.write('\n')
    writeBlock()

    const finish = (value: string | null): void => {
      if (closed) {
        return
      }
      closed = true
      input.removeListener('keypress', onKeypress)
      // 光标回到选项块首行，清掉整块，打印结果（保留上方版本预览）
      output.write(`\x1b[${count - 1}A\r\x1b[J`)
      const picked = value === null ? undefined : options.find(option => option.value === value)
      output.write(value === null ? '已取消\n' : `已选择：${picked?.label ?? value}\n`)
      if (typeof input.setRawMode === 'function') {
        input.setRawMode(previousRaw)
      }
      input.pause()
      resolve(value)
    }

    const redraw = (): void => {
      output.write(`\x1b[${count - 1}A\r`)
      writeBlock()
    }

    const onKeypress = (str: string | undefined, key: readline.Key | undefined): void => {
      if (key?.ctrl && key.name === 'c') {
        finish(null)
        return
      }
      if (!key) {
        return
      }
      if (key.name === 'up' || key.name === 'k') {
        index = nextSelectIndex(index, -1, count)
        redraw()
        return
      }
      if (key.name === 'down' || key.name === 'j') {
        index = nextSelectIndex(index, 1, count)
        redraw()
        return
      }
      if (key.name === 'return' || key.name === 'enter') {
        finish(options[index].value)
        return
      }
      if (key.name === 'escape' || key.name === 'q') {
        finish(null)
        return
      }
      if (str && /^[1-9]$/.test(str)) {
        const numeric = Number(str)
        if (numeric >= 1 && numeric <= count) {
          index = numeric - 1
          redraw()
          finish(options[index].value)
        }
      }
    }
    input.on('keypress', onKeypress)
  })
}

/** 一次交互会话（版本选择 + 清空确认可复用同一个 readline 实例）。 */
export interface PromptSession {
  get(): PromptIO
  close(): void
}

export function createPromptSession(): PromptSession {
  let io: PromptIO | undefined
  return {
    get: () => (io ??= createCliPromptIO()),
    close: () => {
      io?.close()
      io = undefined
    },
  }
}

/** 解析版本选择输入：序号 1-5 或选项名；空回车 = 4（不升版本）。无效返回 null。 */
export function parseReleaseVersionChoice(raw: string): ReleaseVersionChoice | null {
  const value = raw.trim().toLowerCase()
  if (value === '') {
    return 'current'
  }
  switch (value) {
    case '1':
    case 'patch':
    case 'p':
      return 'patch'
    case '2':
    case 'minor':
      return 'minor'
    case '3':
    case 'major':
      return 'major'
    case '4':
    case 'current':
    case 'none':
    case 'n':
    case 'keep':
      return 'current'
    case '5':
    case 'pack':
    case 'pack-only':
    case 'only-pack':
      return 'pack'
    case '6':
    case 'cancel':
    case 'q':
    case 'quit':
    case 'abort':
      return 'cancel'
    default:
      return null
  }
}

function nextVersions(version: string): { patch: string; minor: string; major: string } | null {
  try {
    return {
      patch: bumpVersion(version, 'patch'),
      minor: bumpVersion(version, 'minor'),
      major: bumpVersion(version, 'major'),
    }
  } catch {
    return null
  }
}

/** 版本选择的可选项（真实键盘选择器与编号菜单共用同一语义与顺序）。 */
export function releaseVersionOptions(): SelectOption[] {
  return [
    { value: 'patch', label: 'patch  修订号 +1' },
    { value: 'minor', label: 'minor  次版本 +1（修订号归零）' },
    { value: 'major', label: 'major  主版本 +1（次版本、修订号归零）' },
    { value: 'current', label: '不升版本（默认；按当前声明版本发布）' },
    { value: 'pack', label: '仅打包（不升版本、不改 current/发布状态；输出到 release/packages/<releaseId>/）' },
    { value: 'cancel', label: '取消发布' },
  ]
}

/** 渲染版本选择的前言（模块当前版本 + 升级预览 + 选项说明）；键盘选择器在其下画选项块。 */
export function renderReleaseVersionIntro(
  strategy: 'project' | 'snapshot',
  items: ReleaseVersionItem[],
): string {
  const lines: string[] = []
  lines.push('')
  const sourceNote =
    strategy === 'snapshot'
      ? 'snapshot 策略：版本源为根 package.json 的 releases（release.module 映射）'
      : 'project 策略：版本源为 release.version > versions.json > 工程根 package.json.version'
  lines.push(`[orkit] 发布版本选择（${sourceNote}）`)
  lines.push('  当前版本与升级预览：')
  const width = Math.max(24, ...items.map(item => item.label.length + 2))
  for (const item of items) {
    const label = item.label.padEnd(width)
    if (item.pinned) {
      lines.push(`    ${label}${item.version ?? '（未声明）'}  （release.version 固定，不能自动升级）`)
      continue
    }
    const next = item.version ? nextVersions(item.version) : null
    if (item.version && next) {
      lines.push(`    ${label}${item.version}  → patch ${next.patch} / minor ${next.minor} / major ${next.major}`)
    } else {
      lines.push(`    ${label}${item.version ?? '（未声明版本）'}`)
    }
  }
  if (strategy === 'snapshot') {
    lines.push('  升级会改写根 package.json 的 releases（不自动 commit），并按新版本发布本次发布的模块；')
  } else {
    lines.push('  升级会改写版本文件（versions.json 与存在 package.json 的 Node 工程；不自动 commit）并发布；')
  }
  lines.push('  不升版本：按当前声明版本发布；仅打包：不改版本/current/发布状态，输出到 release/packages/<releaseId>/。')
  lines.push('')
  return lines.join('\n')
}

/** 渲染版本选择菜单（纯文本回退：非键盘 IO / 测试用；纯函数）。 */
export function renderReleaseVersionMenu(
  strategy: 'project' | 'snapshot',
  items: ReleaseVersionItem[],
): string {
  const lines: string[] = [renderReleaseVersionIntro(strategy, items)]
  lines.push('    1) patch  修订号 +1')
  lines.push('    2) minor  次版本 +1（修订号归零）')
  lines.push('    3) major  主版本 +1（次版本、修订号归零）')
  lines.push('    4) 不升版本（按当前声明版本发布）')
  lines.push('    5) 仅打包（不升版本、不改 current/发布状态；输出到 release/packages/<releaseId>/）')
  lines.push('    6) 取消发布')
  lines.push('')
  return lines.join('\n')
}

export interface AskVersionInput {
  strategy: 'project' | 'snapshot'
  items: ReleaseVersionItem[]
  io?: PromptIO
}

/**
 * 询问发布版本选择：
 * - 真实 TTY（PromptIO 提供 select）：↑/↓ 高亮移动、Enter 确认、数字 1-6 快选、q/Esc 取消，默认高亮「不升版本」；
 * - 纯文本回退（测试用 IO / 无 select）：输入序号或选项名，空回车 = 不升版本，非法重问；
 * 两种方式下 Ctrl+C / 中断均视为取消。
 */
export async function askReleaseVersionChoice(input: AskVersionInput): Promise<ReleaseVersionChoice> {
  const io = input.io ?? createCliPromptIO()
  const own = !input.io
  try {
    if (io.select) {
      io.write(renderReleaseVersionIntro(input.strategy, input.items))
      io.write('  ↑/↓（或 j/k）移动，Enter 确认；可直接按 1-6；q/Esc 取消。\n')
      const picked = await io.select(releaseVersionOptions(), { initialIndex: 3 })
      return (picked as ReleaseVersionChoice | null) ?? 'cancel'
    }
    io.write(renderReleaseVersionMenu(input.strategy, input.items))
    for (;;) {
      let answer: string
      try {
        answer = await io.question('请输入序号 [1-6]（直接回车 = 4 不升版本）： ')
      } catch {
        return 'cancel'
      }
      const choice = parseReleaseVersionChoice(answer)
      if (choice) {
        return choice
      }
      io.write('  无效选择，请输入 1-6，或 patch / minor / major / current / pack / cancel。\n')
    }
  } finally {
    if (own) {
      io.close()
    }
  }
}

/** 顶层“版本发布方式”菜单选项（键盘选择器用；askReleasePlan）。 */
export function planMenuOptions(): SelectOption[] {
  return [
    { value: 'per-module', label: '逐模块选择…（每个模块独立选 patch / minor / major / 不升）' },
    { value: 'all-patch', label: '全部模块统一 patch' },
    { value: 'all-minor', label: '全部模块统一 minor' },
    { value: 'all-major', label: '全部模块统一 major' },
    { value: 'current', label: '不升版本（按当前声明版本发布）' },
    { value: 'pack', label: '仅打包（不升版本、不改 current/发布状态；输出到 release/packages/<releaseId>/）' },
    { value: 'cancel', label: '取消发布' },
  ]
}

export type VersionMatrixAction = 'confirm' | 'pack' | 'cancel'

export interface VersionMatrixState {
  cursor: number
  levels: ReleaseVersionLevel[]
  action?: VersionMatrixAction
}

export function createVersionMatrixState(count: number): VersionMatrixState {
  return { cursor: 0, levels: Array.from({ length: count }, () => 'none' as ReleaseVersionLevel) }
}

/**
 * 纯函数：把一次按键应用到逐模块版本矩阵状态（便于单测）。
 * ↑/↓（j/k）移动；1/2/3 设 patch/minor/major；0 不升；Enter 确认；p 仅打包；q/Esc 取消。
 * `release.version` 固定（pinned）的工程不允许设置升级级别。
 */
export function advanceVersionMatrix(
  state: VersionMatrixState,
  keyName: string | undefined,
  text: string | undefined,
  pinned: boolean[] = [],
): VersionMatrixState {
  const count = state.levels.length
  if (state.action || count === 0) {
    return state
  }
  if (keyName === 'up' || keyName === 'k') {
    return { ...state, cursor: nextSelectIndex(state.cursor, -1, count) }
  }
  if (keyName === 'down' || keyName === 'j') {
    return { ...state, cursor: nextSelectIndex(state.cursor, 1, count) }
  }
  if (keyName === 'return' || keyName === 'enter') {
    return { ...state, action: 'confirm' }
  }
  if (keyName === 'q' || keyName === 'escape') {
    return { ...state, action: 'cancel' }
  }
  if (keyName === 'p') {
    return { ...state, action: 'pack' }
  }
  if (text && /^[0-3]$/.test(text) && !pinned[state.cursor]) {
    const level: ReleaseVersionLevel = text === '0' ? 'none' : text === '1' ? 'patch' : text === '2' ? 'minor' : 'major'
    const levels = state.levels.slice()
    levels[state.cursor] = level
    return { ...state, levels }
  }
  return state
}

/** 摘要文案：已选升级的模块（不升的省略；全不升显示按当前版本发布）。 */
export function describeMatrixSelection(items: ReleaseVersionItem[], levels: ReleaseVersionLevel[]): string {
  const parts: string[] = []
  items.forEach((item, index) => {
    const level = levels[index] ?? 'none'
    if (level === 'none' || item.pinned) {
      return
    }
    const target = versionLevelTarget(item.version, level)
    parts.push(`${item.label} → ${level} ${target ?? '?'}`)
  })
  return parts.length > 0 ? parts.join('；') : '不升版本（按当前版本发布）'
}

/**
 * 真实 TTY 的逐模块版本矩阵选择（raw mode 键盘事件）。
 * - 每行一个模块：当前版本 → 升级后版本 [级别]；当前行 `❯` 反显；
 * - ↑/↓（j/k）移动；1 patch / 2 minor / 3 major / 0 不升；p 仅打包；Enter 确认；q/Esc/Ctrl+C 取消；
 * - `release.version` 固定的工程禁止设置级别（保留原版本，提示固定）。
 */
export function selectVersionMatrix(
  items: ReleaseVersionItem[],
  opts: { initialLevels?: ReleaseVersionLevel[] } = {},
): Promise<ReleasePlanSelection> {
  const noneLevels = (): ReleaseVersionLevel[] => items.map(() => 'none')
  if (items.length === 0 || !input.isTTY || !output.isTTY) {
    return Promise.resolve({ action: 'cancel', levels: noneLevels() })
  }
  return new Promise<ReleasePlanSelection>(resolve => {
    readline.emitKeypressEvents(input)
    const previousRaw = Boolean((input as { isRaw?: boolean }).isRaw)
    if (typeof input.setRawMode === 'function') {
      input.setRawMode(true)
    }
    input.resume()

    const count = items.length
    const pinned = items.map(item => Boolean(item.pinned))
    let state: VersionMatrixState = {
      cursor: 0,
      levels: items.map((_, index) => opts.initialLevels?.[index] ?? 'none'),
    }
    let closed = false
    const width = Math.max(24, ...items.map(item => item.label.length + 2))

    const row = (index: number): string => {
      const item = items[index]
      const level = state.levels[index] ?? 'none'
      const isCursor = index === state.cursor
      const marker = isCursor ? '❯' : ' '
      const label = item.label.padEnd(width)
      let body: string
      if (item.pinned) {
        body = `${label}${item.version ?? '（未声明）'}  （release.version 固定，不能自动升级）`
      } else {
        const target = level === 'none' ? (item.version ?? '（未声明）') : (versionLevelTarget(item.version, level) ?? '?')
        body = `${label}${item.version ?? '（未声明）'} → ${target}  [${level === 'none' ? '不升' : level}]`
      }
      return isCursor ? `\x1b[7m${marker} ${body}\x1b[0m` : `${marker} ${body}`
    }

    const writeBlock = (): void => {
      for (let i = 0; i < count; i++) {
        output.write(`\x1b[2K${row(i)}${i < count - 1 ? '\n' : ''}`)
      }
    }

    output.write('\n')
    writeBlock()

    const finish = (next: VersionMatrixState): void => {
      if (closed) {
        return
      }
      closed = true
      const action: ReleasePlanSelection['action'] =
        next.action === 'pack' ? 'pack' : next.action === 'cancel' ? 'cancel' : 'release'
      const levels = action === 'release' ? next.levels.slice() : noneLevels()
      // 退出 raw mode 后再写摘要，避免终端把摘要留在高亮块里
      input.removeListener('keypress', onKeypress)
      if (typeof input.setRawMode === 'function') {
        input.setRawMode(previousRaw)
      }
      input.pause()
      output.write(`\x1b[${count - 1}A\r\x1b[J`)
      if (action === 'release') {
        output.write(`已选择：${describeMatrixSelection(items, levels)}\n`)
      } else if (action === 'pack') {
        output.write('已选择：仅打包\n')
      } else {
        output.write('已取消\n')
      }
      resolve({ action, levels })
    }

    const redraw = (): void => {
      output.write(`\x1b[${count - 1}A\r`)
      writeBlock()
    }

    const onKeypress = (str: string | undefined, key: readline.Key | undefined): void => {
      if (key?.ctrl && key.name === 'c') {
        finish({ ...state, action: 'cancel' })
        return
      }
      if (!key) {
        return
      }
      const before = state
      const next = advanceVersionMatrix(state, key.name, str, pinned)
      if (next === before) {
        return
      }
      state = next
      if (next.action) {
        finish(next)
        return
      }
      redraw()
    }
    input.on('keypress', onKeypress)
  })
}

export interface AskReleasePlanInput {
  strategy: 'project' | 'snapshot'
  items: ReleaseVersionItem[]
  io?: PromptIO
}

/**
 * 询问发布计划（真实 TTY）：
 * 顶层菜单：逐模块选择 / 全部统一 patch|minor|major / 不升版本 / 仅打包 / 取消；
 * 选「逐模块选择」进入键盘矩阵（每个模块独立级别）。
 * 非键盘 IO 回退为原文本问答（统一级别 / 不升 / 仅打包 / 取消）。
 */
export async function askReleasePlan(input: AskReleasePlanInput): Promise<ReleasePlanSelection> {
  const io = input.io ?? createCliPromptIO()
  const own = !input.io
  const none = (): ReleaseVersionLevel[] => input.items.map(() => 'none')
  try {
    if (io.select) {
      io.write(renderReleaseVersionIntro(input.strategy, input.items))
      const top = await io.select(planMenuOptions(), { initialIndex: 0 })
      if (top === null || top === 'cancel') {
        return { action: 'cancel', levels: none() }
      }
      if (top === 'pack') {
        return { action: 'pack', levels: none() }
      }
      if (top === 'current') {
        return { action: 'release', levels: none() }
      }
      if (top === 'all-patch' || top === 'all-minor' || top === 'all-major') {
        const level: ReleaseVersionLevel = top === 'all-patch' ? 'patch' : top === 'all-minor' ? 'minor' : 'major'
        return { action: 'release', levels: input.items.map(item => (item.pinned ? 'none' : level)) }
      }
      // per-module
      if (!io.matrix) {
        return { action: 'cancel', levels: none() }
      }
      io.write('  逐模块选择：↑/↓（j/k）移动 · 1 patch · 2 minor · 3 major · 0 不升 · p 仅打包 · Enter 确认并发布 · q 取消\n')
      return await io.matrix(input.items)
    }
    const choice = await askReleaseVersionChoice({ ...input, io })
    if (choice === 'cancel') {
      return { action: 'cancel', levels: none() }
    }
    if (choice === 'pack') {
      return { action: 'pack', levels: none() }
    }
    if (choice === 'current') {
      return { action: 'release', levels: none() }
    }
    return { action: 'release', levels: input.items.map(item => (item.pinned ? 'none' : choice)) }
  } finally {
    if (own) {
      io.close()
    }
  }
}

export interface AskConfirmInput {
  /** 提示语（不含末尾空格） */
  message: string
  /** 默认是否 No（回车 = No）；默认 true */
  io?: PromptIO
}

/** y/N 确认；回车、n、no 或中断均返回 false；无效输入重新提示。 */
export async function askConfirm(input: AskConfirmInput): Promise<boolean> {
  const io = input.io ?? createCliPromptIO()
  const own = !input.io
  try {
    for (;;) {
      let answer: string
      try {
        answer = await io.question(`${input.message} [y/N] `)
      } catch {
        return false
      }
      const value = answer.trim().toLowerCase()
      if (value === '') {
        return false
      }
      if (['y', 'yes', '是', '确认'].includes(value)) {
        return true
      }
      if (['n', 'no', '否', '取消'].includes(value)) {
        return false
      }
      io.write('  请输入 y 或 n（回车默认 No）。\n')
    }
  } finally {
    if (own) {
      io.close()
    }
  }
}

/** 用户取消发布：退出码 130（与 Ctrl+C 一致），JSON 模式由 CLI 输出 error；人类模式打印取消信息。 */
export function cancelledRelease(context: CommandContext, message = '已取消发布'): CommandResult {
  if (!context.json) {
    context.logger.info(message)
  }
  return { ok: false, exitCode: 130, error: { code: 'RELEASE_CANCELLED', message } }
}
