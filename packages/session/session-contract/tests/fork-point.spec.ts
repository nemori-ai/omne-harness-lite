import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import {
  forkPointAtEnd,
  forkPointBefore,
  forkPointText,
  forkRowOf,
  judgeForkPoint,
  ownPositionAfter,
  parseForkPoint,
  settledAt,
  type ForkFacts,
  type ForkPoint,
} from '@omne-harness/session-contract'
import { answering, asking } from './fork-scene.ts'

const POINT: ForkPoint = { epoch: 'key/epoch:0', upper: '4', position: '40' }
const FACTS: ForkFacts = {
  rows: '6',
  next: 'assistant',
  current: true,
  running: true,
  floor: '38',
  tail: '44',
}

type Cell = Readonly<{
  name: string
  point?: Partial<ForkPoint>
  facts?: Partial<ForkFacts>
  answer: ReturnType<typeof judgeForkPoint>
}>

const CELLS: readonly Cell[] = [
  { name: 'the rows before an assistant message are a boundary', answer: 'boundary' },
  {
    name: 'the whole view of an idle source is a boundary',
    point: { upper: '6' },
    facts: { next: null, running: false },
    answer: 'boundary',
  },
  {
    name: 'the whole view is no boundary while a Run of the source is unfinished',
    point: { upper: '6' },
    facts: { next: null, running: true },
    answer: 'not-a-boundary',
  },
  {
    name: 'the whole of an epoch the source left is no boundary',
    point: { upper: '6' },
    facts: { next: null, running: false, current: false },
    answer: 'not-a-boundary',
  },
  {
    name: 'rows before a tool message are no boundary',
    facts: { next: 'tool' },
    answer: 'not-a-boundary',
  },
  {
    name: 'rows before a user message are no boundary',
    facts: { next: 'user' },
    answer: 'not-a-boundary',
  },
  {
    name: 'an epoch the source never had is refused',
    facts: { rows: null },
    answer: 'unknown-epoch',
  },
  {
    name: 'an upper bound past the rows of the epoch is refused',
    point: { upper: '7' },
    answer: 'out-of-bounds',
  },
  { name: 'no row at all is refused', point: { upper: '0' }, answer: 'out-of-bounds' },
  {
    name: 'an upper bound that is no number is refused',
    point: { upper: 'x' },
    answer: 'out-of-bounds',
  },
  {
    name: 'a position past the log of the source is refused',
    point: { position: '45' },
    answer: 'out-of-bounds',
  },
  {
    name: 'a position below an entry of the prefix is refused',
    point: { position: '37' },
    answer: 'out-of-bounds',
  },
  {
    name: 'the position of the last entry of the prefix is accepted',
    point: { position: '38' },
    answer: 'boundary',
  },
  {
    name: 'the tail of the source log is accepted',
    point: { position: '44' },
    answer: 'boundary',
  },
  {
    name: 'an upper bound with a number in it is refused',
    point: { upper: '4x' },
    answer: 'out-of-bounds',
  },
  {
    name: 'an upper bound that ends in a number is refused',
    point: { upper: 'x4' },
    answer: 'out-of-bounds',
  },
  {
    name: 'a position that starts as a number is refused',
    point: { position: '40x' },
    answer: 'out-of-bounds',
  },
  {
    name: 'part of the view of an idle source is no boundary',
    facts: { next: null, running: false },
    answer: 'not-a-boundary',
  },
  {
    name: 'the last row is no boundary while a row is said to follow it',
    point: { upper: '6' },
    facts: { next: 'user', running: false },
    answer: 'not-a-boundary',
  },
  {
    name: 'a position that is no number is refused',
    point: { position: '' },
    answer: 'out-of-bounds',
  },
]

describe('a fork point is the input of one model request (SF-4)', () => {
  it.each(CELLS)('$name', cell => {
    expect(judgeForkPoint({ ...POINT, ...cell.point }, { ...FACTS, ...cell.facts })).toBe(
      cell.answer,
    )
  })
})

describe('the position axis of a forked session goes on after the fork point (SF-3)', () => {
  it('numbers the first entry after the position of the point, and later ones after its own last', () => {
    expect(ownPositionAfter(null, null)).toBe(1n)
    expect(ownPositionAfter(null, POINT)).toBe(41n)
    expect(ownPositionAfter('57', POINT)).toBe(58n)
    expect(ownPositionAfter('3', null)).toBe(4n)
  })

  it('names the point before the asking message, an assistant message, whatever came after it', () => {
    expect(forkPointBefore('key/epoch:0', { seq: '4', role: 'assistant' }, '44')).toEqual({
      epoch: 'key/epoch:0',
      upper: '3',
      position: '44',
    })
    expect(forkPointBefore('key/epoch:0', { seq: '2', role: 'assistant' }, '44')?.upper).toBe('1')
    expect(forkPointBefore('key/epoch:0', undefined, '44')).toBeNull()
    expect(forkPointBefore('key/epoch:0', { seq: '3', role: 'tool' }, '44')).toBeNull()
    expect(forkPointBefore('key/epoch:0', { seq: '1', role: 'assistant' }, '44')).toBeNull()
  })
})

describe('a fork point travels as one text', () => {
  it('reads back the point it wrote and nothing else', () => {
    const text = forkPointText(POINT)
    expect(text).toBe(JSON.stringify([POINT.epoch, POINT.upper, POINT.position]))
    expect(parseForkPoint(text)).toEqual(POINT)
    const bad = ['', '[]', '["e","1"]', '["e","1","2","3"]', '[1,"1","2"]', '["e",1,"2"]']
    for (const value of [...bad, '["e","1",2]', '{"epoch":"e"}', 'null'])
      expect(parseForkPoint(value)).toBeNull()
  })
})

const VISIBLE = { toHuman: true, toModel: true }
function said(role: 'user' | 'system_reminder' | 'assistant', name: string): Message {
  const judged = judgeMessage({
    id: 'msg_abcdefghijklmnopqrstuv',
    role,
    blocks: [{ kind: 'text', id: name, text: name, visibility: VISIBLE }],
  })
  if (!('ok' in judged)) throw new Error(`the ${role} fixture is invalid`)
  return judged.ok
}

/** The newest rows up to the point, ending in each kind of row the upper bound can be. */
const UPPER_ROWS: Readonly<Record<string, readonly Message[]>> = {
  'a delivered input': [asking('a', ['c1']), answering('c1'), said('user', 'u')],
  'a reminder': [asking('a', ['c1']), answering('c1'), said('system_reminder', 'r')],
  'the last result of parallel calls': [
    asking('a', ['c1', 'c2']),
    answering('c1'),
    answering('c2'),
  ],
  'an assistant message without calls': [said('user', 'u'), said('assistant', 'a')],
  'an assistant message with a call': [said('user', 'u'), asking('a', ['c1'])],
}
const SETTLED = new Set(Object.keys(UPPER_ROWS).filter(name => !name.includes('with a call')))
const NEXT = ['assistant', 'tool', 'user', 'system_reminder', null] as const

const THIRD_CELLS = Object.entries(UPPER_ROWS).flatMap(([upper, messages]) =>
  NEXT.map(next => ({
    upper,
    next,
    facts: { next, settled: settledAt(messages.map(forkRowOf), '4') },
    answer:
      next === 'assistant' || (next !== 'tool' && SETTLED.has(upper))
        ? 'boundary'
        : 'not-a-boundary',
  })),
)

describe('a fork point after rows whose every call is answered, and before no result (SF-4)', () => {
  it.each(THIRD_CELLS)('the upper row is $upper, the next is $next', cell => {
    expect(judgeForkPoint(POINT, { ...FACTS, ...cell.facts })).toEqual(cell.answer)
  })

  it('is not settled while a result of the last assistant message is missing, or the rows reach back to none', () => {
    const rowsOf = (messages: readonly Message[]) => messages.map(forkRowOf)
    const pending = rowsOf([said('user', 'u'), asking('a', ['c1', 'c2']), answering('c1')])
    const results = rowsOf([answering('c1'), answering('c2'), said('user', 'u')])
    expect([settledAt(pending, '3'), settledAt(results, '9'), settledAt(results, '3')]).toEqual([
      false,
      false,
      true,
    ])
  })

  it('names the end of a view only while no call of it waits, with the tail of the log', () => {
    const rows = [said('user', 'u'), asking('a', ['c1'])].map(forkRowOf)
    const done = [...rows, forkRowOf(answering('c1'))]
    expect(forkPointAtEnd('key/epoch:0', { upper: '3', rows: done }, '44')).toEqual({
      epoch: 'key/epoch:0',
      upper: '3',
      position: '44',
    })
    expect(forkPointAtEnd('key/epoch:0', { upper: '2', rows }, '44')).toBeNull()
    expect(forkPointAtEnd('key/epoch:0', { upper: '0', rows: [] }, '44')).toBeNull()
  })
})
