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
    expect(doubted.events(SESSION, A, 0n)).toBeNull()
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

  it('answer nothing when the events they hold end before the head says', () => {
    const counts = new PublishedCounts()
    counts.confirm(SESSION, 1, JSON.stringify([touched(A, page(4, [1, 2]))]))
    expect(counts.events(SESSION, A, 0n)).toBeNull()
  })
})
