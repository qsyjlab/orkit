import assert from 'node:assert/strict'
import test from 'node:test'

import {
  advanceVersionMatrix,
  askConfirm,
  askReleasePlan,
  askReleaseVersionChoice,
  canPrompt,
  createVersionMatrixState,
  describeMatrixSelection,
  nextSelectIndex,
  parseReleaseVersionChoice,
  planMenuOptions,
  releaseVersionOptions,
  renderReleaseVersionIntro,
  renderReleaseVersionMenu,
} from '../src/prompt.ts'
import type { PromptIO, ReleaseVersionLevel, SelectOption } from '../src/prompt.ts'

function fakeIO(answers: string[]): PromptIO & { writes: string[]; questions: string[]; closed: boolean } {
  const io = {
    writes: [] as string[],
    questions: [] as string[],
    closed: false,
    write(text: string) {
      io.writes.push(text)
    },
    async question(query: string) {
      io.questions.push(query)
      const next = answers.shift()
      if (next === undefined) {
        throw new Error('EOF')
      }
      return next
    },
    close() {
      io.closed = true
    },
  }
  return io
}

test('parseReleaseVersionChoice: 序号/选项名/空回车默认不升版本/非法返回 null', () => {
  assert.equal(parseReleaseVersionChoice('1'), 'patch')
  assert.equal(parseReleaseVersionChoice('2'), 'minor')
  assert.equal(parseReleaseVersionChoice('3'), 'major')
  assert.equal(parseReleaseVersionChoice('4'), 'current')
  assert.equal(parseReleaseVersionChoice('5'), 'pack')
  assert.equal(parseReleaseVersionChoice('6'), 'cancel')
  assert.equal(parseReleaseVersionChoice(''), 'current')
  assert.equal(parseReleaseVersionChoice('  '), 'current')
  assert.equal(parseReleaseVersionChoice('PATCH'), 'patch')
  assert.equal(parseReleaseVersionChoice('minor'), 'minor')
  assert.equal(parseReleaseVersionChoice('major'), 'major')
  assert.equal(parseReleaseVersionChoice('none'), 'current')
  assert.equal(parseReleaseVersionChoice('keep'), 'current')
  assert.equal(parseReleaseVersionChoice('pack-only'), 'pack')
  assert.equal(parseReleaseVersionChoice('q'), 'cancel')
  assert.equal(parseReleaseVersionChoice('9'), null)
  assert.equal(parseReleaseVersionChoice('xyz'), null)
  assert.equal(parseReleaseVersionChoice('m'), null)
})

test('renderReleaseVersionMenu: snapshot / project 均给出升级预览、仅打包选项与固定版本提示', () => {
  const snapshot = renderReleaseVersionMenu('snapshot', [
    { label: 'portal（self/portal）', version: '1.2.3' },
    { label: 'admin（self/admin）', version: '0.1.2' },
  ])
  assert.ok(snapshot.includes('snapshot 策略'))
  assert.ok(snapshot.includes('1.2.3  → patch 1.2.4 / minor 1.3.0 / major 2.0.0'))
  assert.ok(snapshot.includes('0.1.2  → patch 0.1.3 / minor 0.2.0 / major 1.0.0'))
  assert.ok(snapshot.includes('1) patch'))
  assert.ok(snapshot.includes('4) 不升版本'))
  assert.ok(snapshot.includes('5) 仅打包'))
  assert.ok(snapshot.includes('6) 取消发布'))
  assert.ok(snapshot.includes('根 package.json 的 releases'))

  const project = renderReleaseVersionMenu('project', [
    { label: 'self/web', version: '0.1.0' },
    { label: 'self/pinned', version: '2.0.0', pinned: true },
    { label: 'self/missing', version: null },
  ])
  assert.ok(project.includes('project 策略'))
  assert.ok(project.includes('0.1.0  → patch 0.1.1 / minor 0.2.0 / major 1.0.0'))
  assert.ok(project.includes('release.version 固定，不能自动升级'))
  assert.ok(project.includes('（未声明版本）'))
  assert.ok(project.includes('versions.json'))
})

test('askReleaseVersionChoice: 重试非法输入；空回车 = 不升版本；取消/中断 = cancel', async () => {
  const retry = fakeIO(['xyz', '1'])
  assert.equal(await askReleaseVersionChoice({ strategy: 'snapshot', items: [{ label: 'portal', version: '1.0.3' }], io: retry }), 'patch')
  assert.equal(retry.questions.length, 2)
  assert.ok(retry.writes.some(line => line.includes('无效选择')))
  assert.ok(retry.writes[0].includes('发布版本选择'))

  const enter = fakeIO([''])
  assert.equal(await askReleaseVersionChoice({ strategy: 'project', items: [{ label: 'web', version: '0.1.0' }], io: enter }), 'current')

  const pack = fakeIO(['5'])
  assert.equal(await askReleaseVersionChoice({ strategy: 'project', items: [{ label: 'web', version: '0.1.0' }], io: pack }), 'pack')

  const cancel = fakeIO(['6'])
  assert.equal(await askReleaseVersionChoice({ strategy: 'project', items: [{ label: 'web', version: '0.1.0' }], io: cancel }), 'cancel')

  const eof = fakeIO([])
  assert.equal(await askReleaseVersionChoice({ strategy: 'project', items: [{ label: 'web', version: '0.1.0' }], io: eof }), 'cancel')
})

test('askConfirm: 回车默认 No；y 确认；非法输入重试；中断视为 No', async () => {
  assert.equal(await askConfirm({ message: '清空？', io: fakeIO(['']) }), false)
  assert.equal(await askConfirm({ message: '清空？', io: fakeIO(['y']) }), true)
  assert.equal(await askConfirm({ message: '清空？', io: fakeIO(['YES']) }), true)
  assert.equal(await askConfirm({ message: '清空？', io: fakeIO(['n']) }), false)
  const retry = fakeIO(['maybe', 'y'])
  assert.equal(await askConfirm({ message: '清空？', io: retry }), true)
  assert.equal(retry.questions.length, 2)
  assert.ok(retry.writes.some(line => line.includes('请输入 y 或 n')))
  assert.equal(await askConfirm({ message: '清空？', io: fakeIO([]) }), false)
})

test('canPrompt: --json / --no-prompt / CI 一律禁用（非 TTY 环境返回 false）', () => {
  assert.equal(canPrompt({ json: true }, {}), false)
  assert.equal(canPrompt({ json: false }, { noPrompt: true }), false)
  const previous = process.env.CI
  process.env.CI = '1'
  try {
    assert.equal(canPrompt({ json: false }, {}), false)
  } finally {
    if (previous === undefined) {
      delete process.env.CI
    } else {
      process.env.CI = previous
    }
  }
  // 测试进程 stdin 非 TTY：即使非 json 也不应启用交互
  assert.equal(canPrompt({ json: false }, {}), false)
})


test('nextSelectIndex: ↑/↓ 循环移动下标（含首尾回绕）', () => {
  assert.equal(nextSelectIndex(0, -1, 6), 5)
  assert.equal(nextSelectIndex(5, 1, 6), 0)
  assert.equal(nextSelectIndex(2, 1, 6), 3)
  assert.equal(nextSelectIndex(0, 0, 6), 0)
  assert.equal(nextSelectIndex(0, 1, 1), 0)
  assert.equal(nextSelectIndex(3, -1, 1), 0)
})

test('releaseVersionOptions: 6 个选项顺序与语义（patch/minor/major/不升/仅打包/取消）', () => {
  const options = releaseVersionOptions()
  assert.deepEqual(
    options.map(option => option.value),
    ['patch', 'minor', 'major', 'current', 'pack', 'cancel'],
  )
  assert.ok(options[3]?.label.includes('不升版本'))
  assert.ok(options[3]?.label.includes('默认'))
  assert.ok(options[4]?.label.includes('仅打包'))
  assert.ok(options[5]?.label.includes('取消'))
})

test('askReleaseVersionChoice: 提供 select 的真实 TTY IO 走键盘选择（默认高亮不升版本）', async () => {
  const calls: Array<{ options: SelectOption[]; initialIndex?: number }> = []
  const writes: string[] = []
  const io: PromptIO = {
    write: text => {
      writes.push(text)
    },
    question: async () => {
      throw new Error('不应走文本问答')
    },
    close: () => {},
    select: async (options, opts) => {
      calls.push({ options, initialIndex: opts?.initialIndex })
      return 'minor'
    },
  }
  const choice = await askReleaseVersionChoice({
    strategy: 'snapshot',
    items: [{ label: 'portal', version: '1.0.3' }],
    io,
  })
  assert.equal(choice, 'minor')
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.initialIndex, 3)
  assert.deepEqual(calls[0]?.options.map(option => option.value), ['patch', 'minor', 'major', 'current', 'pack', 'cancel'])
  // 前言含模块当前版本与升级预览；键盘提示存在
  assert.ok(writes.join('').includes('1.0.3  → patch 1.0.4 / minor 1.1.0 / major 2.0.0'))
  assert.ok(writes.join('').includes('↑/↓'))
})

test('askReleaseVersionChoice: select 返回 null（q/Esc/Ctrl+C）视为 cancel', async () => {
  const io: PromptIO = {
    write: () => {},
    question: async () => {
      throw new Error('不应走文本问答')
    },
    close: () => {},
    select: async () => null,
  }
  assert.equal(
    await askReleaseVersionChoice({ strategy: 'project', items: [{ label: 'web', version: '0.1.0' }], io }),
    'cancel',
  )
})

test('renderReleaseVersionIntro: 只有预览与说明，不含编号选项块（键盘选择器自行绘制选项）', () => {
  const intro = renderReleaseVersionIntro('snapshot', [{ label: 'portal', version: '1.0.3' }])
  assert.ok(intro.includes('1.0.3  → patch 1.0.4 / minor 1.1.0 / major 2.0.0'))
  assert.equal(intro.includes('1) patch'), false)
  const menu = renderReleaseVersionMenu('snapshot', [{ label: 'portal', version: '1.0.3' }])
  assert.ok(menu.includes('1) patch'))
})


test('planMenuOptions: 顶层菜单含逐模块 / 统一三级别 / 不升 / 仅打包 / 取消', () => {
  const values = planMenuOptions().map(option => option.value)
  assert.deepEqual(values, ['per-module', 'all-patch', 'all-minor', 'all-major', 'current', 'pack', 'cancel'])
  assert.ok(planMenuOptions()[0]?.label.includes('逐模块'))
})

test('advanceVersionMatrix: ↑/↓ 移动、1/2/3/0 设级别、pinned 不可设、Enter/p/q 动作', () => {
  let state = createVersionMatrixState(3)
  assert.equal(state.cursor, 0)
  assert.deepEqual(state.levels, ['none', 'none', 'none'])

  state = advanceVersionMatrix(state, 'down', '', [])
  assert.equal(state.cursor, 1)
  state = advanceVersionMatrix(state, '1', '1', []) // 当前行 → patch
  assert.deepEqual(state.levels, ['none', 'patch', 'none'])
  state = advanceVersionMatrix(state, '2', '2', [])
  assert.deepEqual(state.levels, ['none', 'minor', 'none'])
  state = advanceVersionMatrix(state, '3', '3', [])
  assert.deepEqual(state.levels, ['none', 'major', 'none'])
  state = advanceVersionMatrix(state, '0', '0', [])
  assert.deepEqual(state.levels, ['none', 'none', 'none'])

  // 第 3 行 release.version 固定：按 1 不改变（cursor 1 → down → 2）
  state = advanceVersionMatrix(state, 'down', '', [])
  assert.equal(state.cursor, 2)
  state = advanceVersionMatrix(state, '1', '1', [false, false, true])
  assert.deepEqual(state.levels, ['none', 'none', 'none'])

  // ↑ 循环、j/k 别名
  state = advanceVersionMatrix(state, 'up', '', [])
  assert.equal(state.cursor, 1)
  state = advanceVersionMatrix(state, 'k', 'k', [])
  assert.equal(state.cursor, 0)
  state = advanceVersionMatrix(state, 'down', '', [])
  assert.equal(state.cursor, 1)

  // 动作
  assert.equal(advanceVersionMatrix(state, 'return', '', []).action, 'confirm')
  assert.equal(advanceVersionMatrix(state, 'q', 'q', []).action, 'cancel')
  assert.equal(advanceVersionMatrix(state, 'escape', '', []).action, 'cancel')
  assert.equal(advanceVersionMatrix(state, 'p', 'p', []).action, 'pack')
})

test('describeMatrixSelection: 只列已升级模块；全不升显示按当前版本发布', () => {
  const items = [
    { label: 'portal', version: '1.0.3' },
    { label: 'admin', version: '0.0.3' },
    { label: 'sdk', version: '1.0.0' },
  ]
  const text = describeMatrixSelection(items, ['patch', 'none', 'minor'])
  assert.ok(text.includes('portal → patch 1.0.4'))
  assert.ok(text.includes('sdk → minor 1.1.0'))
  assert.equal(text.includes('admin'), false)
  assert.ok(describeMatrixSelection(items, ['none', 'none', 'none']).includes('不升版本'))
})

test('askReleasePlan: 逐模块矩阵路径（select + matrix）与统一级别/不升/仅打包/取消', async () => {
  const items = [
    { label: 'portal', version: '1.0.3' },
    { label: 'admin', version: '0.0.3', pinned: true },
  ]

  function ioFor(top: string | null, levels?: ReleaseVersionLevel[]) {
    const calls: { selectOptions?: SelectOption[]; matrixItems?: unknown[] } = {}
    const io: PromptIO = {
      write: () => {},
      question: async () => {
        throw new Error('不应走文本问答')
      },
      close: () => {},
      select: async options => {
        calls.selectOptions = options
        return top
      },
      matrix: async (matrixItems, opts) => {
        calls.matrixItems = matrixItems
        assert.equal(opts, undefined)
        return { action: 'release', levels: levels ?? matrixItems.map(() => 'none') }
      },
    }
    return { io, calls }
  }

  // 逐模块：返回每模块独立的 levels
  const per = ioFor('per-module', ['minor', 'none'])
  assert.deepEqual(await askReleasePlan({ strategy: 'snapshot', items, io: per.io }), {
    action: 'release',
    levels: ['minor', 'none'],
  })
  assert.deepEqual(per.calls.selectOptions?.map(option => option.value), planMenuOptions().map(option => option.value))

  // 统一 minor：pinned 的工程保持 none
  const all = ioFor('all-minor')
  assert.deepEqual(await askReleasePlan({ strategy: 'project', items, io: all.io }), {
    action: 'release',
    levels: ['minor', 'none'],
  })
  // 统一 major
  const allMajor = ioFor('all-major')
  assert.deepEqual(await askReleasePlan({ strategy: 'snapshot', items, io: allMajor.io }), {
    action: 'release',
    levels: ['major', 'none'],
  })
  // 不升版本
  const cur = ioFor('current')
  assert.deepEqual(await askReleasePlan({ strategy: 'snapshot', items, io: cur.io }), { action: 'release', levels: ['none', 'none'] })
  // 仅打包 / 取消
  assert.deepEqual(await askReleasePlan({ strategy: 'snapshot', items, io: ioFor('pack').io }), { action: 'pack', levels: ['none', 'none'] })
  assert.deepEqual(await askReleasePlan({ strategy: 'snapshot', items, io: ioFor(null).io }), { action: 'cancel', levels: ['none', 'none'] })
})

test('askReleasePlan: 无 select 的文本回退（统一级别 / 空回车不升 / 仅打包 / 取消）', async () => {
  const items = [{ label: 'portal', version: '1.0.3' }]
  assert.deepEqual(await askReleasePlan({ strategy: 'snapshot', items, io: fakeIO(['2']) }), { action: 'release', levels: ['minor'] })
  assert.deepEqual(await askReleasePlan({ strategy: 'snapshot', items, io: fakeIO(['']) }), { action: 'release', levels: ['none'] })
  assert.deepEqual(await askReleasePlan({ strategy: 'snapshot', items, io: fakeIO(['5']) }), { action: 'pack', levels: ['none'] })
  assert.deepEqual(await askReleasePlan({ strategy: 'snapshot', items, io: fakeIO(['6']) }), { action: 'cancel', levels: ['none'] })
})
