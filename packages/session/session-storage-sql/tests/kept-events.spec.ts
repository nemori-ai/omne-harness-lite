import type { JsonValue } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { PublishedCounts } from '../src/published-count.ts'

const SESSION = 'session'
const A = 'exe_a'
const B = 'exe_b'

const event = (sequence: number) => ({
  sequence: String(sequence),
  published: '1',
  ord: sequence,
  kind: 'event',
  kinds: ['waiting'],
  source: null,
  consequences: null,
  control: null,
  batch: null,
  body: { at: sequence },
})

const page = (
  through: number,
  sequences: readonly number[],
  receipt: unknown = { r: through },
) => ({
  kind: 'events',
  revision: String(through),
  receipt,
  emittedThrough: String(through),
  ended: null,
  events: sequences.map(event),
  next: null,
})

const touched = (execution: string, value: unknown): JsonValue =>
  ({ execution, page: value }) as JsonValue

describe('the events a process keeps of what it published', () => {
  it('answer a reader whose cursor is in reach, as long as no publication came since', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(2, [1, 2]))]))
    counts.confirm(SESSION, 2, JSON.stringify([touched(A, page(3, [3]))]))
    expect(counts.events(SESSION, A, 1n)).toMatchObject({
      revision: '3',
      emittedThrough: '3',
      events: [{ sequence: '2' }, { sequence: '3' }],
    })
    expect(counts.events(SESSION, A, 3n)).toMatchObject({ events: [] })
  })

  it('answer nothing before the first event they hold, or once a reader moved past it', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(5, [4, 5]))]))
    expect(counts.events(SESSION, A, 2n)).toBeNull()
    expect(counts.events(SESSION, A, 4n)).toMatchObject({ events: [{ sequence: '5' }] })
    expect(counts.events(SESSION, A, 3n)).toBeNull()
  })

  it('answer nothing once a publication they did not see came, or the count is in doubt', () => {
    const missed = new PublishedCounts()
    missed.confirm(SESSION, 1, JSON.stringify([touched(A, page(1, [1]))]))
    missed.confirm(SESSION, 3, JSON.stringify([touched(B, page(1, [1]))]))
    expect(missed.events(SESSION, A, 0n)).toBeNull()
    expect(missed.events(SESSION, B, 0n)).toMatchObject({ events: [{ sequence: '1' }] })
    const read = new PublishedCounts()
    read.confirm(SESSION, 1, JSON.stringify([touched(A, page(1, [1]))]))
    read.confirm(SESSION, 2)
    expect(read.events(SESSION, A, 0n)).toBeNull()
    const doubted = new PublishedCounts()
    doubted.confirm(SESSION, 1, JSON.stringify([touched(A, page(1, [1]))]))
    doubted.doubt(SESSION)
    expect(doubted.get(SESSION)).toBeUndefined()
    expect(doubted.events(SESSION, A, 0n)).toBeNull()
    doubted.confirm(SESSION, 0)
    expect(doubted.get(SESSION)).toBe(0)
  })

  it('join every page that follows the run, however many came before', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(2, [1, 2]))]))
    counts.confirm(SESSION, 2, JSON.stringify([touched(A, page(3, [3]))]))
    counts.confirm(SESSION, 3, JSON.stringify([touched(A, page(4, [4]))]))
    expect(counts.events(SESSION, A, 0n)?.events).toHaveLength(4)
  })

  it('keep an execution again from a page after it was let go', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, null)]))
    counts.confirm(SESSION, 2, JSON.stringify([touched(A, page(3, [3]))]))
    expect(counts.events(SESSION, A, 2n)).toMatchObject({ events: [{ sequence: '3' }] })
  })

  it('fold what a publication carried back after a read already counted it', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(1, [1]))]))
    counts.confirm(SESSION, 2)
    counts.confirm(SESSION, 2, JSON.stringify([touched(A, page(2, [2]))]))
    expect(counts.events(SESSION, A, 1n)).toMatchObject({ events: [{ sequence: '2' }] })
  })

  it('answer again once a count in doubt reads back unchanged', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(1, [1]))]))
    counts.doubt(SESSION)
    counts.confirm(SESSION, 1)
    expect(counts.events(SESSION, A, 0n)).toMatchObject({ events: [{ sequence: '1' }] })
  })

  it('keep what they hold when the count is read again unchanged, and keep other executions through a publication', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(1, [1]))]))
    counts.confirm(SESSION, 1)
    counts.confirm(SESSION, 2, JSON.stringify([touched(B, page(1, [1]))]))
    expect(counts.events(SESSION, A, 0n)).toMatchObject({ events: [{ sequence: '1' }] })
  })

  it('let an execution go when it holds no events now, or its head has no receipt', () => {
    const counts = new PublishedCounts()
    counts.confirm(
      SESSION,
      1,
      JSON.stringify([touched(A, page(1, [1])), touched(B, page(1, [1], null))]),
    )
    counts.confirm(SESSION, 2, JSON.stringify([touched(A, null)]))
    expect(counts.events(SESSION, A, 0n)).toBeNull()
    expect(counts.events(SESSION, B, 0n)).toBeNull()
  })

  it('keep the events they hold when a publication moves the head without adding any', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(2, [1, 2]))]))
    counts.confirm(SESSION, 2, JSON.stringify([touched(A, { ...page(2, []), ended: { at: 2 } })]))
    expect(counts.events(SESSION, A, 0n)).toMatchObject({
      ended: { at: 2 },
      events: [{ sequence: '1' }, { sequence: '2' }],
    })
  })

  it('keep nothing for an execution whose first page they see adds no events', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(3, []))]))
    expect(counts.events(SESSION, A, 3n)).toBeNull()
  })

  // The store may hold events past what the head of the execution says it emitted.
  it('answer only from a run that reaches back to the cursor, though the head lags', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(5, [4, 5, 6]))]))
    expect(counts.events(SESSION, A, 2n)).toBeNull()
    expect(counts.events(SESSION, A, 3n)).toMatchObject({
      events: [{ sequence: '4' }, { sequence: '5' }, { sequence: '6' }],
    })
  })

  it('start the run over when a page does not join it', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(2, [1, 2]))]))
    counts.confirm(SESSION, 2, JSON.stringify([touched(A, page(5, [5, 6, 7]))]))
    expect(counts.events(SESSION, A, 2n)).toBeNull()
    expect(counts.events(SESSION, A, 4n)).toMatchObject({
      events: [{ sequence: '5' }, { sequence: '6' }, { sequence: '7' }],
    })
  })

  it('keep nothing before a reader that moved past it', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(5, [1, 2, 3, 4, 5, 6, 7]))]))
    expect(counts.events(SESSION, A, 4n)?.events).toHaveLength(3)
    expect(counts.events(SESSION, A, 2n)).toBeNull()
  })

  it('keep a long stream in reach while the reader moves along it', () => {
    const counts = new PublishedCounts()
    const run = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, index) => from + index)
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(300, run(1, 300)))]))
    expect(counts.events(SESSION, A, 300n)).toMatchObject({ events: [] })
    counts.confirm(SESSION, 2, JSON.stringify([touched(A, page(600, run(301, 600)))]))
    expect(counts.events(SESSION, A, 300n)?.events).toHaveLength(300)
  })

  it('let an execution go once it would hold more events than they keep', () => {
    const run = (count: number) => Array.from({ length: count }, (_, index) => index + 1)
    const full = new PublishedCounts()
    full.confirm(SESSION, 1, JSON.stringify([touched(A, page(512, run(512)))]))
    expect(full.events(SESSION, A, 0n)?.events).toHaveLength(512)
    const over = new PublishedCounts()
    over.confirm(SESSION, 1, JSON.stringify([touched(A, page(513, run(513)))]))
    expect(over.events(SESSION, A, 0n)).toBeNull()
    const joined = new PublishedCounts()
    joined.confirm(SESSION, 1, JSON.stringify([touched(A, page(511, run(511)))]))
    joined.confirm(SESSION, 2, JSON.stringify([touched(A, page(512, [512]))]))
    expect(joined.events(SESSION, A, 0n)?.events).toHaveLength(512)
    joined.confirm(SESSION, 3, JSON.stringify([touched(A, page(513, [513]))]))
    expect(joined.events(SESSION, A, 0n)).toBeNull()
  })

  it('answer nothing when the events they hold end before the head says', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(4, [1, 2]))]))
    expect(counts.events(SESSION, A, 0n)).toBeNull()
  })
})
