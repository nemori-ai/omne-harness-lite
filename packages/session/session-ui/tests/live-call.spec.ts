import { describe, expect, it } from 'vitest'
import { EMPTY_CONTENT, mergeHistory, type WireEntry } from '../src/model/content.ts'
import { conversationItems, joinCalls, type Item } from '../src/model/conversation.ts'
import { callOpen, handedBy, lastSaid, openCall } from '../src/model/live-call.ts'
import {
  assistantEntry,
  messageEntry,
  plainEntry,
  toolCallBlock,
  toolResultEntry,
  userEntry,
} from './fixtures/frames.ts'
import { toPlain, type Plain } from '../src/model/plain.ts'
import { foldedEntry, liveEntries, typedRouted } from './fixtures/live-call.ts'

const call = 'call-1'
const STARTED = '2026-12-08T09:30:00.000Z'

const itemsOf = (entries: readonly WireEntry[]): readonly Item[] =>
  conversationItems(mergeHistory(EMPTY_CONTENT, entries), false)

const typed = userEntry('30', '30', '顺便把会议挪到三点')
const toolCall = [
  messageEntry('31', '31', 'assistant', [toolCallBlock('t1', 'Calendar', { at: '15:00' })]),
  toolResultEntry('32', '32', 't1', 'moved'),
]
const delivered = plainEntry('51', '51', 'message.delivered', {
  message: {
    id: `msg_${call}-seq-2`,
    role: 'system_reminder',
    blocks: [{ kind: 'text', id: 'b', visibility: { toHuman: true, toModel: false }, text: 'x' }],
  },
})

/** One call: the session opens, two people speak, a person types, a tool runs, a gap, a hand-over, the end. */
const scene: readonly WireEntry[] = [
  ...liveEntries(10, { call, kind: 'started', seq: 1, at: STARTED }),
  ...liveEntries(12, {
    call,
    kind: 'transcript',
    seq: 2,
    who: 'caller',
    text: '你好',
    startMs: 1200,
    endMs: 1900,
  }),
  ...liveEntries(14, {
    call,
    kind: 'transcript',
    seq: 3,
    who: 'model',
    text: '在的',
    startMs: 3400,
    endMs: 4000,
  }),
  ...liveEntries(16, {
    call,
    kind: 'transcript',
    seq: 4,
    who: 'caller',
    text: '查下明天的天气',
    startMs: 65_000,
    endMs: 67_000,
  }),
  typed,
  ...toolCall,
  ...liveEntries(40, { call, kind: 'gap', from: 5, to: 6 }),
  ...liveEntries(42, { call, kind: 'delegation', seq: 7 }),
  ...liveEntries(44, { call, kind: 'command', seq: 8 }),
  ...liveEntries(46, { call, kind: 'asleep', seq: 9 }),
  foldedEntry('50', call, 2, 6),
  delivered,
  ...liveEntries(60, { call, kind: 'ended', outcome: 'failed', reason: 'stream-lost' }),
]

describe('a live call in the conversation: one block of its transcript (Session SPEC: the conversation page)', () => {
  it('draws the words of each side with its moment, a gap and a hand-over; splits where other items stand between', () => {
    const [typedItem, toolItem] = itemsOf([typed, ...toolCall])
    expect(itemsOf(scene)).toEqual([
      {
        kind: 'call',
        key: '11',
        call,
        head: { startedAt: STARTED, end: { outcome: 'failed', reason: 'stream-lost' }, said: 3 },
        ended: true,
        lines: [
          { kind: 'said', key: '13', who: 'user', text: '你好', atMs: 1200 },
          { kind: 'said', key: '15', who: 'agent', text: '在的', atMs: 3400 },
          { kind: 'said', key: '17', who: 'user', text: '查下明天的天气', atMs: 65_000 },
        ],
      },
      typedItem,
      toolItem,
      {
        kind: 'call',
        key: '41',
        call,
        head: null,
        ended: true,
        lines: [
          { kind: 'gap', key: '41' },
          { kind: 'handed', key: '43' },
        ],
      },
    ])
  })

  it('draws no item for a routed input that is not a live call: an ordinary session reads as before', () => {
    const ordinary = [
      userEntry('1', '1', '第一句', 'msg_a'),
      typedRouted('2', 'in_a'),
      assistantEntry('3', '3', '回答'),
      userEntry('4', '4', '第二句', 'msg_b'),
      typedRouted('5', 'in_b'),
      ...toolCall,
    ]
    const [, otherSource] = liveEntries(6, {
      call,
      kind: 'transcript',
      seq: 2,
      who: 'caller',
      text: '不是通话的',
    })
    const notLive = plainEntry('7', '7', 'intake.routed', {
      ...(toPlain(otherSource!.payload) as Record<string, Plain>),
      source: { name: 'session.background-outcome', role: 'system_reminder' },
    })
    ordinary.push(notLive)
    const before = ordinary.filter(entry => entry.kind !== 'intake.routed')
    expect(itemsOf(ordinary)).toEqual(itemsOf(before))
    expect(itemsOf(ordinary).map(item => item.kind)).not.toContain('unknown')
  })

  it('draws none of the reminders of a call, the one folded for the model among them', () => {
    const reminders = scene.filter(entry => entry.kind !== 'intake.routed')
    expect(itemsOf(reminders)).toEqual(itemsOf([typed, ...toolCall]))
    expect(itemsOf([foldedEntry('9', call, 1, 3)])).toEqual([])
  })

  it('heads a call it read no start of with what it knows; an old end without its outcome says nothing more', () => {
    const items = itemsOf([
      ...liveEntries(12, { call, kind: 'transcript', seq: 2, who: 'model', text: '好' }),
      ...liveEntries(14, { call, kind: 'ended' }),
    ])
    expect(items).toEqual([
      {
        kind: 'call',
        key: '13',
        call,
        head: { startedAt: null, end: { outcome: null, reason: null }, said: 1 },
        ended: true,
        lines: [{ kind: 'said', key: '13', who: 'agent', text: '好', atMs: null }],
      },
    ])
  })

  it('keeps two calls apart, each with its own head', () => {
    const items = itemsOf([
      ...liveEntries(10, { call: 'a', kind: 'started', seq: 1, at: STARTED }),
      ...liveEntries(12, { call: 'b', kind: 'started', seq: 1 }),
      ...liveEntries(14, { call: 'a', kind: 'transcript', seq: 2, who: 'caller', text: '甲' }),
    ])
    expect(
      items.map(item => (item.kind === 'call' ? [item.key, item.call, item.head] : item)),
    ).toEqual([
      ['11', 'a', { startedAt: STARTED, end: null, said: 1 }],
      ['13', 'b', { startedAt: null, end: null, said: 0 }],
      ['15', 'a', null],
    ])
  })
})

describe('blocks a filter left side by side', () => {
  it('joins neighbouring blocks of one call into the first, and leaves other neighbours alone', () => {
    const [block] = itemsOf(scene)
    const [other] = itemsOf(liveEntries(80, { call: 'call-2', kind: 'started', seq: 1 }))
    if (block?.kind !== 'call' || other === undefined) throw new Error('no blocks')
    const tail = { ...block, key: '90', head: null, lines: [{ kind: 'gap' as const, key: '90' }] }
    expect(joinCalls([block, tail, other])).toEqual([
      { ...block, lines: [...block.lines, { kind: 'gap', key: '90' }] },
      other,
    ])
  })
})

describe('a call as its entries arrive (Session SPEC: the conversation page)', () => {
  it('grows the one block it has; the block keeps its key, no new block is drawn', () => {
    const first = scene.slice(0, 8)
    let content = EMPTY_CONTENT
    const seen: (readonly unknown[])[] = []
    for (const entry of first) {
      content = mergeHistory(content, [entry])
      seen.push(
        conversationItems(content, false).map(item =>
          item.kind === 'call' ? [item.key, item.lines.length] : item.key,
        ),
      )
    }
    expect(seen).toEqual([
      [],
      [['11', 0]],
      [['11', 0]],
      [['11', 1]],
      [['11', 1]],
      [['11', 2]],
      [['11', 2]],
      [['11', 3]],
    ])
  })
})

describe('a long call read a page at a time, newest first (Session SPEC: the conversation page)', () => {
  it('joins into the same blocks as one read of the whole', () => {
    const whole = itemsOf(scene)
    let content = EMPTY_CONTENT
    for (let end = scene.length; end > 0; end -= 5)
      content = mergeHistory(content, scene.slice(Math.max(0, end - 5), end))
    expect(conversationItems(content, false)).toEqual(whole)
  })
})

describe('whether a call of the session is open', () => {
  const read = (entries: readonly WireEntry[]) =>
    callOpen(mergeHistory(EMPTY_CONTENT, entries).entries)
  it('is open once a call began and until it ended', () => {
    const began = liveEntries(10, { call, kind: 'started', seq: 1, at: STARTED })
    expect(read([])).toBe(false)
    expect(read(began)).toBe(true)
    expect(
      read([...began, ...liveEntries(20, { call, kind: 'ended', outcome: 'completed' })]),
    ).toBe(false)
  })
  it('a later call that began keeps it open after an earlier one ended', () => {
    const entries = [
      ...liveEntries(10, { call, kind: 'started', seq: 1, at: STARTED }),
      ...liveEntries(20, { call, kind: 'ended', outcome: 'completed' }),
      ...liveEntries(30, { call: 'call-2', kind: 'started', seq: 1, at: STARTED }),
    ]
    expect(read(entries)).toBe(true)
  })
})

describe('the call open now and its last words, for the stage', () => {
  it('is the latest begun and not ended; its last two things said, oldest first', () => {
    const entries = [
      ...liveEntries(10, { call: 'a', kind: 'started', seq: 1 }),
      ...liveEntries(12, { call: 'a', kind: 'transcript', seq: 2, who: 'caller', text: '一' }),
      ...liveEntries(14, { call: 'a', kind: 'transcript', seq: 3, who: 'model', text: '二' }),
      ...liveEntries(16, { call: 'a', kind: 'gap', from: 4, to: 5 }),
      ...liveEntries(18, { call: 'a', kind: 'transcript', seq: 6, who: 'caller', text: '三' }),
    ]
    const read = mergeHistory(EMPTY_CONTENT, entries).entries
    expect([openCall(read), lastSaid(read, 'a').map(line => [line.who, line.text])]).toEqual([
      'a',
      [
        ['agent', '二'],
        ['user', '三'],
      ],
    ])
    const ended = mergeHistory(EMPTY_CONTENT, [
      ...entries,
      ...liveEntries(20, { call: 'a', kind: 'ended' }),
    ]).entries
    expect(openCall(ended)).toEqual(null)
  })

  it("counts what a call handed over: its own hand-overs, not another call's and not its other frames", () => {
    const read = mergeHistory(EMPTY_CONTENT, [
      ...liveEntries(10, { call: 'a', kind: 'started', seq: 1 }),
      ...liveEntries(12, { call: 'a', kind: 'delegation', seq: 2 }),
      ...liveEntries(14, { call: 'a', kind: 'command', seq: 3 }),
      ...liveEntries(16, { call: 'b', kind: 'delegation', seq: 1 }),
      ...liveEntries(18, { call: 'a', kind: 'delegation', seq: 4 }),
    ]).entries
    expect([handedBy(read, 'a'), handedBy(read, 'b'), handedBy(read, 'c')]).toEqual([2, 1, 0])
  })
})
