import type { SentFact, TransportFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { OPENROUTER_ACCOUNTING } from '../src/testing/fixtures.ts'
import { carriedStates } from '../src/engine-request.ts'
import { factsOfSend } from '../src/fact-stream.ts'
import type { CarriedState, PiResponseDecoder } from '../src/family.ts'
import type { ExchangeResult, HttpExchange } from '../src/http.ts'
import { FRAMES } from './support/test-family.ts'

const A = 'msg_aaaaaaaaaaaaaaaaaaaaaa'
const B = 'msg_bbbbbbbbbbbbbbbbbbbbbb'
const COMPLETED: TransportFact = {
  kind: 'ended',
  termination: { kind: 'completed', reason: 'stop' },
}
const dropped = (type: string, path: string): TransportFact => ({
  kind: 'diagnostic',
  value: { kind: 'upstream-transformed', type, path, reason: 'prefix_binding_mismatch' },
})

function exchangeOf(chunks: readonly string[], closed: { body: boolean }): HttpExchange {
  const result: ExchangeResult = {
    kind: 'ok',
    status: 200,
    headers: {},
    body: {
      claim: () =>
        (async function* () {
          try {
            for (const chunk of chunks) yield new TextEncoder().encode(chunk)
          } finally {
            closed.body = true
          }
        })(),
      letGo: () => undefined,
    } as never,
  }
  return {
    result: Promise.resolve(result),
    stop: () => {},
    stopped: Promise.resolve(),
    requestMaySent: () => true,
  }
}

function sendOf(
  reports: readonly TransportFact[],
  carried: readonly { message: string; at: string | null }[],
  closed = { body: false },
): AsyncGenerator<SentFact> {
  let first = true
  const decoder: PiResponseDecoder = {
    accept: () => {
      const ok = first ? reports : []
      first = false
      return { ok }
    },
    end: () => ({ ok: [COMPLETED] }),
  }
  return factsOfSend({
    exchange: exchangeOf(['data: {}\n\n', 'data: {}\n\n'], closed),
    decoder,
    route: {
      url: new URL('https://gateway.test/'),
      endMarker: null,
      requestEncoding: null,
      framing: 'events',
      accounting: OPENROUTER_ACCOUNTING,
      auth: null,
    },
    limits: FRAMES,
    diagnostics: [],
    carried: carried as readonly CarriedState[],
  })
}

async function all(facts: AsyncGenerator<SentFact>): Promise<SentFact[]> {
  const seen: SentFact[] = []
  for await (const fact of facts) seen.push(fact)
  return seen
}

describe('a reasoning state the upstream reports it dropped', () => {
  it('is named, right after the report, as the one message the call does not carry again (C5)', async () => {
    const report = dropped('thinking_dropped', 'messages.1.content.0')
    const facts = await all(
      sendOf(
        [report],
        [
          { message: A, at: 'messages.1.content.0' },
          { message: B, at: 'messages.3.content.0' },
        ],
      ),
    )
    expect(facts.slice(0, 3)).toEqual([
      { kind: 'response', request: null },
      report,
      { kind: 'replay-not-accepted', messages: [A] },
    ])
    expect(facts.at(-1)).toEqual(COMPLETED)
  })

  it('names nothing for a fact that is no diagnostic', async () => {
    const opened: TransportFact = {
      kind: 'block-open',
      index: '0',
      mode: 'append',
      content: 'text',
    }
    const facts = await all(sendOf([opened], [{ message: A, at: 'messages.1.content.0' }]))
    expect(facts).toContainEqual(opened)
    expect(facts.some(fact => fact.kind === 'replay-not-accepted')).toBe(false)
  })

  it('names a message once when two of its blocks sit at the place reported', async () => {
    const facts = await all(
      sendOf(
        [dropped('thinking_dropped', 'messages.1.content.0')],
        [
          { message: A, at: 'messages.1.content.0' },
          { message: A, at: 'messages.1.content.0' },
        ],
      ),
    )
    expect(facts.filter(fact => fact.kind === 'replay-not-accepted')).toEqual([
      { kind: 'replay-not-accepted', messages: [A] },
    ])
  })

  it.each([
    [
      'a drop at a place no carried state sits',
      dropped('thinking_dropped', 'messages.5.content.0'),
    ],
    ['another transformation at the place', dropped('cache_control_moved', 'messages.1.content.0')],
    [
      'another diagnostic',
      { kind: 'diagnostic', value: { kind: 'event-skipped', type: 'ping' } } as const,
    ],
  ] as const)('names nothing for %s', async (_name, report) => {
    const facts = await all(sendOf([report], [{ message: A, at: 'messages.1.content.0' }]))
    expect(facts.some(fact => fact.kind === 'replay-not-accepted')).toBe(false)
  })

  it('stops reading the body when its reader stops before the end', async () => {
    const closed = { body: false }
    const facts = sendOf(
      [dropped('thinking_dropped', 'messages.1.content.0')],
      [{ message: A, at: 'messages.1.content.0' }],
      closed,
    )
    for await (const fact of facts) if (fact.kind === 'replay-not-accepted') break
    expect(closed.body).toBe(true)
  })
})

describe('the reasoning states an engine request carries', () => {
  it('are the messages it carries a state of, with no place: the upstream names none', () => {
    const treatments = [
      { index: 0, message: A, continuable: true, carry: [1], thinking: 'native' },
      { index: 1, message: B, continuable: true, carry: [], thinking: 'native' },
      { index: 2, message: B, continuable: false, reason: 'scope' },
    ] as never
    expect(carriedStates(treatments)).toEqual([{ message: A, at: null }])
  })
})
