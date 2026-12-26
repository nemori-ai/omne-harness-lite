import { describe, expect, it } from 'vitest'
import {
  applySnapshot,
  EMPTY_CONTENT,
  mergeHistory,
  type Content,
  type WireEntry,
} from '../src/model/content.ts'
import {
  callStanding,
  conversationItems,
  toolResultText,
  type Item,
} from '../src/model/conversation.ts'
import { INITIAL, step } from '../src/model/session-machine.ts'
import {
  assistantEntry,
  messageEntry,
  page,
  plainEntry,
  snapshotTree,
  toolCallBlock,
  toolResultEntry,
  userEntry,
} from './fixtures/frames.ts'

const visibility = { toHuman: true, toModel: true }

const bound = (id: string, action: string, reference: string) =>
  plainEntry(id, id, 'call.bound', {
    registration: { binding: { producer: { kind: 'tool', call: reference }, action } },
  })
const answered = (id: string, action: string, callId: string, text: string) =>
  messageEntry(id, id, 'tool', [
    { kind: 'tool_result', id: `${action}/result`, visibility, callId },
    { kind: 'text', id: `${action}/0`, visibility, text },
  ])
const started = (id: string, run: string) => plainEntry(id, id, 'run.started', { run })
const ended = (id: string, run: string, outcome: string) =>
  plainEntry(id, id, 'run.terminal', { terminal: { run, outcome } })
const reminder = (id: string, text: string, toHuman: boolean) =>
  plainEntry(id, id, 'message.system_reminder', {
    message: {
      id: `msg_${id}`,
      role: 'system_reminder',
      blocks: [{ kind: 'text', id: 'b', visibility: { toHuman, toModel: true }, text }],
    },
    source: { owner: 'session', record: 'r', revision: '1', digest: 'd' },
  })

/** Two sessions of one thread; the provider numbers its calls from call_1 again in the second. */
const FIRST: readonly WireEntry[] = [
  userEntry('1', '1', '看一下购物车'),
  started('2', 'run_1'),
  messageEntry('3', '3', 'assistant', [toolCallBlock('call_1', 'read', { path: 'old.ts' })]),
  bound('4', 'act_1', 'ref_old'),
  answered('5', 'act_1', 'call_1', '旧的内容'),
  plainEntry('6', '6', 'session.handed-off', { baton: { text: '交接棒' }, calledFor: 'budget' }),
  ended('7', 'run_1', 'handed-off'),
]
const OPENED = plainEntry('8', '7', 'session.opened', {
  ordinal: 2,
  after: 'run_1',
  goesOn: { input: 'in_goes_on', loop: 'main' },
})
const SECOND: readonly WireEntry[] = [
  OPENED,
  reminder('9', '交接棒', true),
  reminder('10', 'Go on with the work from there', false),
  plainEntry('11', '7', 'intake.routed', {
    input: 'in_goes_on',
    source: { name: 'session.goes-on' },
  }),
  started('12', 'run_2'),
  messageEntry('13', '13', 'assistant', [toolCallBlock('call_1', 'read', { path: 'new.ts' })]),
  bound('14', 'act_1', 'ref_new'),
  answered('15', 'act_1', 'call_1', '新的内容'),
  assistantEntry('16', '16', '看完了'),
  ended('17', 'run_2', 'completed'),
]
const BACKGROUND_OUTCOME = plainEntry('18', '18', 'message.system_reminder', {
  message: {
    id: 'msg_18',
    role: 'system_reminder',
    blocks: [
      { kind: 'text', id: 'blk/returned', visibility, text: 'returned' },
      { kind: 'text', id: 'out', visibility, text: '后台跑完了' },
    ],
  },
  source: { owner: 'background-tool-execution', record: 'ref_old', revision: '1', digest: 'd' },
})

const read = (entries: readonly WireEntry[]): Content => mergeHistory(EMPTY_CONTENT, entries)

const calls = (items: readonly Item[]) =>
  items.flatMap(item =>
    item.kind !== 'message'
      ? []
      : item.parts.flatMap(part =>
          part.kind === 'tool-call'
            ? [
                {
                  asked: part.arguments,
                  answer: toolResultText(part),
                  reference: part.reference,
                  standing: callStanding(part),
                },
              ]
            : [],
        ),
  )
const OLD = {
  asked: { path: 'old.ts' },
  answer: '旧的内容',
  reference: 'ref_old',
  standing: 'returned',
}
const NEW = {
  asked: { path: 'new.ts' },
  answer: '新的内容',
  reference: 'ref_new',
  standing: 'returned',
}

describe('a history over two sessions whose calls have the same numbers', () => {
  it('gives each call its own result and reference, and leaves no result over', () => {
    const items = conversationItems(read([...FIRST, ...SECOND]), false)
    expect(calls(items)).toEqual([OLD, NEW])
    expect(items.filter(item => item.kind === 'message' && item.role === 'tool')).toEqual([])
  })

  it('keeps an earlier call without a result ended while the later one of its number goes on', () => {
    const unanswered = FIRST.filter(entry => entry.kind !== 'message.tool')
    const going = SECOND.slice(0, 6)
    const [old, now] = calls(conversationItems(read([...unanswered, ...going]), true))
    expect([old?.standing, now?.standing]).toEqual(['no-result', 'working'])
  })

  it('draws what a call of the first session ended with in the background as that call', () => {
    const items = conversationItems(read([...FIRST, ...SECOND, BACKGROUND_OUTCOME]), false)
    expect(calls([items.at(-1)!])).toEqual([{ ...OLD, answer: '后台跑完了' }])
  })

  it('pairs the reply being written with the calls of the current session only', () => {
    const live = applySnapshot(
      read([...FIRST, ...SECOND.slice(0, 5)]),
      snapshotTree('1', '1', [{ index: '0', block: toolCallBlock('call_1', 'read', {}) }]),
      '12',
    )
    if (live.kind !== 'applied') throw new Error('snapshot not applied')
    expect(calls(conversationItems(live.content, true)).at(-1)).toMatchObject({
      answer: null,
      standing: 'working',
    })
  })

  it('reads the same whether it came in one page or page by page, the later part first', () => {
    const paged = mergeHistory(mergeHistory(EMPTY_CONTENT, SECOND.slice(3), 2), [
      ...FIRST,
      ...SECOND.slice(0, 3),
    ])
    expect(conversationItems(paged, false)).toEqual(
      conversationItems(read([...FIRST, ...SECOND]), false),
    )
  })

  it('pairs a call on an older page with its result on the first one, both of a later session', () => {
    const opened = step(INITIAL, { kind: 'open-session', session: 'ses_a' }).state
    if (opened.kind !== 'open') throw new Error('not open')
    const answer = (entries: readonly WireEntry[], next: string | null) =>
      ({ outcome: 'succeeded', body: { ...page(entries, '17', next), segment: 2 } }) as const
    const first = step(opened, {
      kind: 'history-read',
      session: 'ses_a',
      token: 1,
      answer: answer(SECOND.slice(7), 'c'),
    }).state
    const whole = step(first, {
      kind: 'older-read',
      session: 'ses_a',
      token: 1,
      answer: answer(SECOND.slice(4, 7), 'd'),
    }).state
    if (whole.kind !== 'open') throw new Error('not open')
    expect(calls(conversationItems(whole.content, false))).toEqual([NEW])
  })

  it('keeps the two sessions apart while the page with the line between them is not read yet', () => {
    const gapped = mergeHistory(read(FIRST), SECOND.slice(4), 2)
    expect(calls(conversationItems(gapped, false))).toEqual([OLD, NEW])
  })
})

describe('where one session follows another', () => {
  it('is one line, and the handoff, its baton and the words that go on draw nothing more', () => {
    const items = conversationItems(read([...FIRST.slice(5), ...SECOND.slice(0, 4)]), true)
    const said = items.map(item => (item.kind === 'marker' ? item.label : item.kind))
    expect(said).toEqual(['', '前面的内容已经交接，上下文还在，接着说就行'])
  })
})

it('keeps a result that no call on the page asked for, in the session it was written in', () => {
  const items = conversationItems(read([toolResultEntry('1', '1', 'call_1', '没有配上的')]), false)
  expect(items).toMatchObject([{ kind: 'message', role: 'tool' }])
})
