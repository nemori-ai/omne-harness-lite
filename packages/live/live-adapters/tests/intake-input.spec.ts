import { createHash } from 'node:crypto'
import {
  sourceRequestIdentities,
  type SessionFailure,
  type SessionId,
  type SessionWork,
} from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  createIntakeSessionPort,
  LIVE_INTAKE,
  LIVE_INTAKE_NOTE,
  stoppedText,
} from '../src/index.ts'
import { T1, textOf } from './world.ts'

type Accept = SessionWork<unknown>['accept']
type Asked = Parameters<Accept>[0]

const LEG = { tenant: textOf(T1), session: 'ses_1', leg: 'leg-1' }
const CONTENT = {
  storage: 'media',
  key: 'k1',
  mediaType: 'image/png',
  bytes: '68',
  digest: 'sha256:aa',
}
const SECOND = { ...CONTENT, key: 'k2', mediaType: 'application/pdf', digest: 'sha256:bb' }
const RECEIPT = { revision: '1', recovered: false } as never
const SYSTEM = { kind: 'system', component: 'live' }

function port(failure?: SessionFailure) {
  const accepted: Asked[] = []
  const accept: Accept = async input => {
    accepted.push(input)
    return failure === undefined ? { ok: RECEIPT } : { failure }
  }
  return { made: createIntakeSessionPort({ system: SYSTEM, accept: () => accept }), accepted }
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex')

describe('an entry of an input source as an input of the session', () => {
  it('is a system reminder of the system principal of Live, from live.intake, with the text and a block per original; said names the source, its originals, wake and carry', async () => {
    const { made, accepted } = port()
    const entry = { text: 'tick 1', contents: [CONTENT, SECOND], wake: true }
    const given = { leg: LEG, source: 'test.ticker', sequence: 1, carry: 3, entry }
    expect(await made.entry(given)).toBe('accepted')
    expect(await made.entry(given)).toBe('accepted')
    const ids = sourceRequestIdentities({
      tenant: T1,
      source: LIVE_INTAKE,
      request: 'leg-1/test.ticker/1',
      session: 'ses_1' as SessionId,
    })
    const id = hash(`live-intake/1:message/${ids.input}`)
    const both = { toHuman: true, toModel: true }
    const one = {
      principal: SYSTEM,
      tenant: T1,
      session: 'ses_1',
      operation: ids.accept,
      value: {
        kind: 'ordinary',
        input: ids.input,
        message: {
          id: `msg_${id.slice(0, 40)}`,
          role: 'system_reminder',
          blocks: [
            { kind: 'text', id: `blk_${id.slice(0, 32)}`, visibility: both, text: 'tick 1' },
            {
              kind: 'image',
              id: `blk_${hash(`${id}/medium`).slice(0, 32)}`,
              visibility: both,
              ref: CONTENT,
              transcript: null,
            },
            {
              kind: 'file',
              id: `blk_${hash(`${id}/medium/1`).slice(0, 32)}`,
              visibility: both,
              ref: SECOND,
              transcript: null,
            },
          ],
        },
        origin: {
          owner: '@omne-harness/live-adapters',
          record: ids.input,
          revision: '1',
          digest: `sha256:${id}`,
        },
        source: LIVE_INTAKE,
        said: {
          source: 'test.ticker',
          text: 'tick 1',
          contents: [CONTENT, SECOND],
          wake: true,
          carry: 3,
        },
      },
    }
    expect(accepted).toEqual([one, one])
  })

  it('without an original is the text alone, and carries what its source declared', async () => {
    const { made, accepted } = port()
    await made.entry({
      leg: LEG,
      source: 'test.ticker',
      sequence: 2,
      carry: 1,
      entry: { text: 'tick 2' },
    })
    const value = accepted[0]?.value as unknown as { message: { blocks: unknown[] }; said: unknown }
    expect([value.message.blocks.length, value.said]).toEqual([
      1,
      { source: 'test.ticker', text: 'tick 2', carry: 1 },
    ])
  })

  it('tells a stopped source as a note the person sees and the model does not, from live.intake-note', async () => {
    const { made, accepted } = port()
    expect(await made.stopped({ leg: LEG, source: 'test.ticker', reason: 'no screen' })).toBe(
      'accepted',
    )
    const value = accepted[0]?.value as {
      source: string
      said: unknown
      message: { blocks: readonly { visibility: unknown; text: string }[] }
    }
    expect([value.source, value.said, value.message.blocks]).toEqual([
      LIVE_INTAKE_NOTE,
      { source: 'test.ticker', stopped: 'no screen' },
      [
        expect.objectContaining({
          visibility: { toHuman: true, toModel: false },
          text: stoppedText('test.ticker', 'no screen'),
        }),
      ],
    ])
  })

  it('answers refused or unknown as Session answered; without Session, unknown', async () => {
    const refusal = { kind: 'archived' } as SessionFailure
    const unknown = { kind: 'commit-unknown' } as SessionFailure
    const given = { leg: LEG, source: 'test.ticker', sequence: 1, carry: 1, entry: { text: 't' } }
    expect(await port(refusal).made.entry(given)).toBe('refused')
    expect(await port(unknown).made.entry(given)).toBe('unknown')
    const unavailable = { kind: 'unavailable' } as SessionFailure
    expect(await port(unavailable).made.entry(given)).toBe('unknown')
    const none = createIntakeSessionPort({ system: SYSTEM, accept: () => undefined })
    expect(await none.entry(given)).toBe('unknown')
  })
})
