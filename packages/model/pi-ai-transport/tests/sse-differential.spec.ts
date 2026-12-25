// The framing by lines against the framing a character at a time, on streams made of what framing is about, cut anywhere.
import { describe, expect, it } from 'vitest'
import { OVERSIZED_EVENT, readSseEvents, SseProtocolError, type Oversized } from '../src/sse.ts'
import { frameEvents as reference } from './support/sse-reference.ts'

const RUNS = 4_000
const PIECES = [
  'data: ',
  'data:',
  'data',
  'event: x',
  ':',
  ' ',
  'a',
  'bcdef',
  'é',
  '你好',
  '😀',
  '\n',
  '\n',
  '\n\n',
  '\r',
  '\r\n',
  '\r\n\r\n',
  '\r\r',
]

function randomOf(seed: number): (below: number) => number {
  let state = seed
  return below => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below
  }
}

type Sample = Readonly<{
  bytes: Uint8Array
  cuts: readonly number[]
  limit: number
  oversized: Oversized
}>

function sampleOf(seed: number): Sample {
  const random = randomOf(seed)
  const text = Array.from({ length: random(40) }, () => PIECES[random(PIECES.length)] ?? '').join(
    '',
  )
  const whole = Buffer.from(random(3) === 0 ? text : `${text}\n\n`)
  // Now and then the stream is not UTF-8, or stops inside a character.
  const bytes = random(12) === 0 ? whole.subarray(0, random(whole.length + 1)) : whole
  if (random(40) === 0 && bytes.length > 0) bytes[random(bytes.length)] = 0xff
  const cuts = Array.from({ length: random(8) }, () => random(bytes.length + 1)).toSorted(
    (a, b) => a - b,
  )
  return {
    bytes,
    cuts,
    limit: 1 + random(random(2) === 0 ? 24 : 200),
    oversized: random(2) === 0 ? 'fail' : 'skip',
  }
}

async function* cutAt({ bytes, cuts }: Sample): AsyncGenerator<Uint8Array> {
  let start = 0
  for (const cut of [...cuts, bytes.length]) {
    yield bytes.subarray(start, cut)
    start = cut
  }
}

/** The events in their order, and how the stream ended. */
async function outcomeOf(events: AsyncIterable<unknown>): Promise<readonly unknown[]> {
  const seen: unknown[] = []
  try {
    for await (const event of events)
      seen.push(event === OVERSIZED_EVENT ? { oversized: true } : event)
  } catch (error) {
    if (!(error instanceof SseProtocolError)) throw error
    return [...seen, { failed: error.reason }]
  }
  return seen
}

describe('framing by lines', () => {
  it(`gives what framing a character at a time gives, on ${String(RUNS)} random streams`, async () => {
    const inputs = new Set<string>()
    const ends = new Map<string, number>()
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const sample = sampleOf(seed)
      const { bytes, cuts, limit, oversized } = sample
      const expected = await outcomeOf(reference(cutAt(sample), limit, oversized))
      const got = await outcomeOf(readSseEvents(cutAt(sample), limit, oversized))
      const told = JSON.stringify([Buffer.from(bytes).toString('latin1'), cuts, limit, oversized])
      expect(got, `seed ${String(seed)}: ${told}`).toEqual(expected)
      inputs.add(told)
      for (const each of expected) {
        const kind = typeof each === 'string' ? 'event' : JSON.stringify(each)
        ends.set(kind, (ends.get(kind) ?? 0) + 1)
      }
    }
    console.info(`distinct streams ${String(inputs.size)}; seen`, Object.fromEntries(ends))
    expect(inputs.size).toBeGreaterThan(200)
    for (const kind of [
      'event',
      '{"oversized":true}',
      '{"failed":"event-too-large"}',
      '{"failed":"unterminated"}',
      '{"failed":"invalid-utf8"}',
    ])
      expect(ends.get(kind) ?? 0, kind).toBeGreaterThan(50)
  })
})
