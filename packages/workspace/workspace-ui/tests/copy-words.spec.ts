import { STATE_LABELS } from '@omne-harness/ui-kit'
import type {
  WorkspaceCopyReworkBody,
  WorkspaceCopyStageBody,
  WorkspaceCopyStopBody,
  WorkspaceLandingBody,
} from '@omne-harness/workspace-protocol'
import { describe, expect, it } from 'vitest'
import {
  checkedWords,
  filesWords,
  rawOfStop,
  reworkWords,
  shortNames,
  stageStanding,
  standingOf,
  stopWords,
  tookWords,
} from '../src/model/copy-words.ts'
import { landingSaid } from '../src/model/landing-words.ts'

const files = (...first: string[]) => ({ count: first.length, first })
const coupon = { kind: 'named', landing: 'lnd_1', name: '优惠券' } as const
const another = { kind: 'another-participant' } as const
const clash = {
  path: 'src/cart.ts',
  how: 'same-lines',
  lines: [9],
  with: [coupon],
  inCopy: 'both',
} as const
const clashing = (
  ...clashes: Extract<WorkspaceCopyReworkBody, { kind: 'clashing' }>['clashes'][number][]
) => ({ kind: 'clashing', count: clashes.length, clashes }) as const
const ENGLISH = /[a-z]+-[a-z]+|ENOENT|too many/u

describe('files', () => {
  it('are named by their last part, and by all of it where two would read the same', () => {
    expect(shortNames(['src/a.ts', 'src/index.ts', 'docs/index.ts'])).toEqual([
      'a.ts',
      'src/index.ts',
      'docs/index.ts',
    ])
  })
  it('more than have room are a number, and more than are named count too', () => {
    expect(filesWords(files('a.ts', 'b.ts'))).toBe('a.ts、b.ts')
    expect(filesWords(files('a', 'b', 'c', 'd'))).toBe('a、b、c 等 4 个文件')
    expect(filesWords({ count: 900, first: ['a'] })).toBe('a 等 900 个文件')
  })
})

describe('why a line was sent back', () => {
  const told: readonly (readonly [WorkspaceCopyReworkBody, string])[] = [
    [clashing(clash), 'cart.ts 第 9 行和优惠券撞上了'],
    [clashing({ ...clash, with: [] }), 'cart.ts 第 9 行和别处的改动撞上了'],
    [clashing({ ...clash, lines: [], with: [another] }), 'cart.ts 和另一位参与者撞上了'],
    [clashing({ ...clash, lines: [3, 9] }, clash), 'cart.ts 第 3、9 行和优惠券撞上了，还有 1 处'],
    [clashing({ ...clash, how: 'gone-and-changed' }), 'cart.ts 一边删了，一边改了，另一边是优惠券'],
    [clashing({ ...clash, how: 'whole-file' }), 'cart.ts 两边都换过，不能按行合，另一边是优惠券'],
    [
      clashing({ ...clash, how: 'file-and-directory' }),
      'cart.ts 一边是文件，一边是目录，另一边是优惠券',
    ],
    [{ kind: 'clashing', count: 3, clashes: [] }, '有 3 处撞上了'],
    [{ kind: 'markers-left', files: files('a.ts') }, 'a.ts 里还有没解完的冲突'],
    [{ kind: 'still-changing', files: files('a.ts') }, '还有程序在写 a.ts'],
    [
      { kind: 'brought-in', files: files('a.ts'), by: [coupon] },
      '优惠券改的 a.ts 带进来了，要再看一遍',
    ],
    [{ kind: 'brought-in', files: files('a.ts'), by: [] }, '别处改的 a.ts 带进来了，要再看一遍'],
    [
      { kind: 'check-failed', command: 'x', brief: '31 条里 1 条没过', said: '' },
      '检查没过：31 条里 1 条没过',
    ],
    [{ kind: 'check-failed', command: 'x', brief: null, said: 'not ok 7' }, '检查没过'],
    [
      { kind: 'check-failed', command: 'x', brief: null, said: null },
      '检查没过，它打印了什么没有拿到',
    ],
    [{ kind: 'unchecked', command: 'x', reason: 'too many files are open' }, '没验成'],
    [{ kind: 'unchecked', command: 'x', reason: 'said: 本机没有装浏览器' }, '没验成'],
    [
      { kind: 'settings-unreadable', file: '.omne/workspace.json', reason: 'x' },
      '.omne/workspace.json 现在读不出，没法验',
    ],
    [
      { kind: 'settings-unreadable', file: '.omne/workspace.json', reason: 'not-json: 3' },
      '.omne/workspace.json 现在读不出，没法验：第 3 行写得不对',
    ],
  ]
  it.each(told)('%j', (why, words) => expect(reworkWords(why)).toBe(words))
})

describe('why a line stopped', () => {
  const one = { count: 1, files: [{ path: 'src/a.ts', why: 'read-only' }] } as const
  const told: readonly (readonly [WorkspaceCopyStopBody, string])[] = [
    [{ kind: 'source-gone', reason: 'not-found' }, 'shop 不在了'],
    [{ kind: 'source-away', reason: 'ENOENT' }, '现在读不到 shop'],
    [{ kind: 'copy-gone', reason: 'x-y' }, '它的那一份目录不在了'],
    [{ kind: 'copy-away', reason: 'x-y' }, '现在读不到它的那一份目录'],
    [{ kind: 'unsupported', reason: 'x-y' }, '这里现在合不了'],
    [
      { kind: 'unsupported', reason: 'git-missing: 2.40 or newer is needed' },
      '服务所在的机器上没有装 Git',
    ],
    [
      { kind: 'source-away', reason: 'store-away' },
      '现在读不到 shop：存着各份底子的地方现在读不到',
    ],
    [{ kind: 'round-failed', reason: 'too many files' }, '这一轮失败了'],
    [{ kind: 'round-failed', reason: '模型断了' }, '这一轮失败了'],
    [{ kind: 'round-cancelled' }, '这一轮被取消了'],
    [{ kind: 'not-permitted' }, '没有权限写 shop'],
    [{ kind: 'source-keeps-changing' }, '一直有程序在写 shop'],
    [{ kind: 'out-of-time' }, '等得太久'],
    [{ kind: 'other-branch', now: 'main', was: 'pay' }, 'shop 现在在 main，这一份是从 pay 来的'],
    [
      { kind: 'other-branch', now: null, was: 'a'.repeat(40) },
      'shop 现在在一个不在分支上的提交，这一份是从提交 aaaaaaaa 来的',
    ],
    [{ kind: 'under-way', what: 'rebase' }, 'shop 正在变基'],
    [{ kind: 'under-way', what: 'am-session' }, 'shop 正忙着别的 Git 操作'],
    [{ kind: 'cannot-write', ...one }, 'a.ts 写不进 shop：它是只读的'],
    [
      { kind: 'copy-cannot-take', ...one, count: 3 },
      'a.ts 写不进它的那一份：它是只读的，还有 2 个文件',
    ],
    [{ kind: 'cannot-write', count: 2, files: [] }, '有 2 个文件写不进 shop'],
    [{ kind: 'no-room', missingBytes: null }, '磁盘满了'],
    [{ kind: 'given-up', rework: clashing(clash) }, '返工太多次：cart.ts 第 9 行和优惠券撞上了'],
  ]
  it.each(told)('%j', (why, words) => {
    expect(stopWords(why, 'shop')).toBe(words)
    expect(words).not.toMatch(ENGLISH)
  })
})

it('how a round failed is kept as it was said, whatever it begins with', () => {
  const why = { kind: 'round-failed', reason: 'timed-out: 5' } as const
  expect(stopWords(why, 'shop')).toBe('这一轮失败了')
  expect(rawOfStop(why)).toBe('timed-out: 5')
  expect(rawOfStop({ ...why, reason: '' })).toBeNull()
  const rework = { kind: 'check-failed', command: 'x', brief: null, said: 'not ok 7' } as const
  expect(rawOfStop({ kind: 'given-up', rework })).toBe('not ok 7')
  expect(rawOfStop({ kind: 'given-up', rework: { ...rework, said: '' } })).toBeNull()
  expect(rawOfStop({ kind: 'given-up', rework: { ...rework, said: null } })).toBeNull()
})

describe('where a line is', () => {
  const landed = { landing: 'lnd_1', isOut: false }
  const as = { why: 'all-landed' } as const
  const closed = { kind: 'closed', keptUntilMs: 1, landed: null } as const
  const told: readonly (readonly [WorkspaceCopyStageBody, string, string | null])[] = [
    [{ kind: 'building' }, '在做', '正在给它铺一份目录'],
    [{ kind: 'working', notYet: null }, '在做', null],
    [{ kind: 'working', notYet: '等设计稿' }, '在做', '这一轮先不合：等设计稿'],
    [{ kind: 'waiting', ahead: 0 }, '排队', '下一个就是它'],
    [{ kind: 'waiting', ahead: 2 }, '排队', '前面还有 2 个'],
    [{ kind: 'taking-in' }, '在验', '正在把 shop 的新改动带进来'],
    [{ kind: 'checking', command: 'npm test', sinceMs: 1 }, '在验', '正在跑 npm test'],
    [{ kind: 'writing' }, '在验', '验过了，正在写进 shop'],
    [
      { kind: 'rework', why: clashing(clash), timesSentBack: 1, isPartly: true },
      '返工',
      'cart.ts 第 9 行和优惠券撞上了。已经合进去了一部分',
    ],
    [{ kind: 'stopped', why: { kind: 'out-of-time' }, isPartly: false }, '停下了', '等得太久'],
    [{ kind: 'done', landed }, '合进来了', null],
    [{ kind: 'done', landed: { ...landed, isOut: true } }, '退回了', null],
    [{ kind: 'done', landed: null }, '已结束', '没有改动'],
    [{ ...closed, as, landed }, '合进来了', null],
    [{ ...closed, as }, '已结束', '没有改动'],
    [{ ...closed, as: { why: 'discarded', repositoriesNotKept: null }, landed }, '丢弃了', null],
    [
      { ...closed, as: { why: 'discarded', repositoriesNotKept: files('vendor/x') } },
      '丢弃了',
      '里面自建的仓库 x 没有留下',
    ],
    [{ ...closed, as: { why: 'not-built', reason: 'stopped' } }, '没建成', '建到一半被取消了'],
    [{ ...closed, as: { why: 'not-built', reason: 'said: EACCES' } }, '没建成', null],
  ]
  it.each(told)('%j', (stage, word, why) => {
    const { state, why: said } = standingOf(stage, 'shop')
    expect([STATE_LABELS[state], said]).toEqual([word, why])
  })
  it('of another participant the word alone is known', () => {
    expect(stageStanding('taking-in')).toEqual({ state: 'checking', why: null })
    expect(stageStanding('done').state).toBe('ended')
  })
})

it('what came in and what was left for later are told together', () => {
  const took = { kind: 'took', atMs: 1, by: [coupon], notTaken: [] } as const
  expect(tookWords({ ...took, files: files('a.ts') })).toBe('优惠券改的 a.ts 带进来了')
  expect(tookWords({ ...took, files: files('b.ts'), notTaken: [clash, clash] })).toBe(
    '优惠券改的 b.ts 带进来了；cart.ts 第 9 行撞着优惠券，还有 1 处，做完再理',
  )
})

it('what was not checked never reads as checked', () => {
  expect(checkedWords('no-check')).toBe('没有验过，项目没写检查')
  expect(checkedWords({ kind: 'unchecked', reason: '要真机才跑得了' })).toBe('没有验过')
  expect(checkedWords({ kind: 'unchecked', reason: 'timed-out: 60' })).toBe(
    '没有验过：检查跑了 60 秒还没跑完',
  )
  expect(checkedWords({ kind: 'unchecked', reason: 'timed out' })).toBe('没有验过')
})

describe('how a landing stands, and what can be done with it', () => {
  const row = {
    kind: 'own',
    landing: 'lnd_1',
    source: 'wsi_1',
    atMs: 1,
    files: files('a.ts'),
    isPartly: false,
    copy: 'wsc_1',
    name: '运费',
    about: '',
    checked: { kind: 'passed', command: 'npm test' },
    commits: 0,
    aside: [],
  } as const
  const said = (standing: WorkspaceLandingBody['standing']) => {
    const { isOut, standing: words, move } = landingSaid({ ...row, standing })
    return [words, move, isOut]
  }
  const knot = { kind: 'entangled', with: [coupon], places: [], moved: files() } as const
  const asked = { kind: 'asked', session: 's' } as const
  const told: readonly (readonly [WorkspaceLandingBody['standing'], unknown])[] = [
    [{ kind: 'in', untilMs: 9 }, [null, 'undo-landing', false]],
    [{ kind: 'in', untilMs: null }, ['过了期限，退不了了', null, false]],
    [{ kind: 'out', atMs: 1, untilMs: 9 }, ['退回了', 'redo-landing', true]],
    [{ kind: 'out', atMs: 1, untilMs: null }, ['退回了，过了期限，要不回来了', null, true]],
    [{ kind: 'going', toward: 'out', waitsFor: null }, ['正在退回', 'undo-landing', false]],
    [
      { kind: 'going', toward: 'in', waitsFor: coupon },
      ['正在放回来，等优惠券写完', 'redo-landing', true],
    ],
    [{ ...knot, toward: 'out', sorting: asked }, ['和优惠券的改动连着，正在理顺', null, false]],
    [
      { ...knot, with: [], moved: files('b.ts'), toward: 'out', sorting: { kind: 'nobody' } },
      ['和后来的改动连着，还没有谁来理顺，b.ts 已经退掉了', 'sort-out-landing', false],
    ],
    [
      { ...knot, toward: 'out', sorting: { kind: 'sorted', session: 's', atMs: 1, landing: null } },
      ['已由 agent 拿掉', 'undo-landing', true],
    ],
    [
      { ...knot, toward: 'in', sorting: { kind: 'sorted', session: 's', atMs: 1, landing: null } },
      ['已由 agent 放回来', 'redo-landing', false],
    ],
    [
      {
        ...knot,
        toward: 'out',
        sorting: { kind: 'not-sorted', session: 's', reason: '测试过不了' },
      },
      ['和优惠券的改动连着，没有理顺', 'sort-out-landing', false],
    ],
    [
      { ...knot, moved: files('b.ts'), isUnseen: true, toward: 'out', sorting: { kind: 'nobody' } },
      [
        '和优惠券的改动连着，还没有谁来理顺，停下时读不到源，不知道退到了哪：b.ts 可能退了，也可能没有',
        'sort-out-landing',
        false,
      ],
    ],
    [
      { ...knot, moved: files('b.ts'), isUnseen: true, toward: 'in', sorting: asked },
      [
        '和优惠券的改动连着，正在理顺，停下时读不到源，不知道放回到了哪：b.ts 可能回来了，也可能没有',
        null,
        true,
      ],
    ],
    [
      { ...knot, isUnseen: true, toward: 'out', sorting: asked },
      ['和优惠券的改动连着，正在理顺，停下时读不到源，不知道退到了哪', null, false],
    ],
    [
      { ...knot, isUnseen: true, toward: 'in', sorting: asked },
      ['和优惠券的改动连着，正在理顺，停下时读不到源，不知道放回到了哪', null, true],
    ],
  ]
  it.each(told)('%j', (standing, expected) => expect(said(standing)).toEqual(expected))

  it('files it had made that were not in their place any more are named, and said to be left alone', () => {
    const notes = (...paths: string[]) => {
      const notThere = { ...files(...paths), first: paths.slice(0, 20) }
      return landingSaid({ ...row, standing: { kind: 'out', atMs: 1, untilMs: 9, notThere } }).notes
    }
    expect(notes('src/a.ts')).toEqual([
      '它新建的 1 个文件退回时已经不在原处，可能被改了名，没有动：a.ts',
    ])
    expect(notes('a.ts', 'b.ts', 'c.ts', 'd.ts')).toEqual([
      '它新建的 4 个文件退回时已经不在原处，可能被改了名，没有动：a.ts、b.ts、c.ts 等',
    ])
  })

  it('what is of another participant can be undone only by whoever may, and tells no command', () => {
    const theirs = {
      kind: 'another-participant',
      landing: 'l',
      source: 's',
      atMs: 1,
      files: files('a.ts'),
      isPartly: true,
      standing: { kind: 'in', untilMs: 9 },
      checked: 'passed',
    } as const
    expect(landingSaid({ ...theirs, mayUndo: false })).toMatchObject({
      name: '另一位参与者',
      command: null,
      move: null,
      notes: ['只合进来了一部分'],
    })
    expect(landingSaid({ ...theirs, mayUndo: true }).move).toBe('undo-landing')
  })
})
