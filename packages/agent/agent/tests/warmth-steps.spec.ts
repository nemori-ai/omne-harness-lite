import { describe, expect, it } from 'vitest'
import type { ModelCallId, ModelInvocationRef } from '@omne-harness/model-contract'
import { succeed, fail } from '@omne-harness/operation-result'
import { WarmthSteps } from '../src/engine/warmth-steps.ts'
import { lastModelCall, modelSeat } from '../src/engine/model-call.ts'
import { invocationParts } from '../src/identities.ts'
import { execution } from './journal-support.ts'
import { alice } from './loop-support.ts'

type Aimed = readonly [kind: 'keep' | 'release', call: string, until: string | null]
type Wish = Readonly<{ runningMs: number; idleMs: number }>

const NOW = '2026-10-19T00:00:00.000Z'
const HOUR = 60 * 60 * 1000
const seatOf = (call: number): ModelInvocationRef =>
  modelSeat(alice.tenant, execution(), call, 0).reference
const idOf = (call: number): ModelCallId => invocationParts(seatOf(call), alice.tenant).call
const callOf = (call: number): string => String(idOf(call))
const none = () => null

/** A drive of its own: only the four things the warmth of a run reads, and a note of what it asked. */
function hostOf(
  options: Readonly<{
    wish?: Wish | 'unavailable'
    warmth?: false
    now?: string | 'unreadable'
  }> = {},
) {
  const asked: Aimed[] = []
  const reads = { wish: 0 }
  const warmth =
    options.warmth === false
      ? undefined
      : {
          keep: async (input: { call: ModelCallId; until: string }) => {
            asked.push(['keep', String(input.call), input.until])
            return succeed(undefined)
          },
          release: async (input: { call: ModelCallId }) => {
            asked.push(['release', String(input.call), null])
            return succeed(undefined)
          },
        }
  const deps = {
    models: warmth === undefined ? {} : { warmth },
    clock: {
      now: async () =>
        options.now === 'unreadable' ? fail({ kind: 'x' }) : succeed(options.now ?? NOW),
    },
    ...(options.wish === undefined
      ? {}
      : {
          warmth: {
            wish: async () => {
              reads.wish += 1
              return options.wish === 'unavailable'
                ? fail({ kind: 'unavailable' })
                : succeed(options.wish)
            },
          },
        }),
  }
  const host = { access: alice, deps } as never
  return { steps: new WarmthSteps(host), asked, reads }
}

const RUNNING: Wish = { runningMs: 2 * HOUR, idleMs: 0 }
const UNTIL = { until: '2026-10-19T02:00:00.000Z' }

describe('the model call a run asked last', () => {
  const model = (kind: 'asked' | 'issued', call: number, named?: 'live') => ({
    kind,
    call,
    target: { kind: 'model', action: `a${call}`, ...(named === undefined ? {} : { named }) },
  })
  const tool = (call: number) => ({
    kind: 'asked',
    call,
    target: { kind: 'tool', tool: 'Files', action: `a${call}` },
  })
  const view = {
    calls: [
      model('issued', 1),
      tool(2),
      model('issued', 3),
      model('issued', 4, 'live'),
      tool(5),
      model('asked', 6),
    ],
    voided: [{ call: 3, cause: 'not-accepted' }],
  } as never
  const at = (call: number, attempt: number) =>
    invocationParts(modelSeat(alice.tenant, execution(), call, attempt).reference, alice.tenant)
      .call

  it('is the latest model call, issued or still asked, before the one named, at the attempt the record holds', () => {
    expect(lastModelCall(view, alice.tenant, execution(), 7)).toBe(at(6, 0))
    expect(lastModelCall(view, alice.tenant, execution(), 6)).toBe(at(3, 1))
    expect(lastModelCall(view, alice.tenant, execution(), 3)).toBe(at(1, 0))
    expect(lastModelCall(view, alice.tenant, execution(), 1)).toBe(null)
  })

  it('passes over the calls to tools and a live call', () => {
    const only = { calls: [tool(1), model('issued', 2, 'live')], voided: [] } as never
    expect(lastModelCall(only, alice.tenant, execution(), 9)).toBe(null)
  })
})

describe('the warmth a run asks of the chain it makes', () => {
  it('gives an admission the instant the tenant allows a running run, and asks the model nothing', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    expect(await steps.wished()).toEqual(UNTIL)
    await steps.asking(idOf(2), none)
    steps.admitted(seatOf(2), true)
    expect(asked).toEqual([])
  })

  it('lets the call kept go before the run asks another, and keeps only the last one', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    steps.admitted(seatOf(2), true)
    await steps.asking(idOf(4), none)
    expect(asked).toEqual([['release', callOf(2), null]])
    steps.admitted(seatOf(4), true)
    await steps.cool()
    expect(asked).toEqual([
      ['release', callOf(2), null],
      ['release', callOf(4), null],
    ])
  })

  it('lets nothing go when the same call is asked again', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    steps.admitted(seatOf(2), true)
    await steps.asking(idOf(2), none)
    steps.admitted(seatOf(2), true)
    expect(asked).toEqual([])
  })

  it('holds nothing once the next call is refused: the call kept went before it was asked', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    steps.admitted(seatOf(2), true)
    await steps.asking(idOf(4), none)
    await steps.asking(idOf(4), none)
    await steps.cool()
    expect(asked).toEqual([['release', callOf(2), null]])
  })

  it('lets go the call its run asked last when a drive that starts anew asks its first', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.asking(idOf(4), () => idOf(2))
    steps.admitted(seatOf(4), true)
    await steps.cool()
    expect(asked).toEqual([
      ['release', callOf(2), null],
      ['release', callOf(4), null],
    ])
  })

  it('keeps the call its run asked last when a drive that starts anew asks that same call', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.asking(idOf(2), () => idOf(2))
    expect(asked).toEqual([])
    await steps.cool()
    expect(asked).toEqual([['release', callOf(2), null]])
  })

  it('looks back at the record only before its first ask', async () => {
    const { steps } = hostOf({ wish: RUNNING })
    let looked = 0
    const last = () => {
      looked += 1
      return idOf(2)
    }
    await steps.asking(idOf(4), last)
    steps.admitted(seatOf(4), true)
    await steps.asking(idOf(6), last)
    expect(looked).toBe(1)
  })

  it('lets the call kept go before the next one, which carries no wish, and keeps none', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    steps.admitted(seatOf(2), true)
    await steps.asking(idOf(4), none)
    steps.admitted(seatOf(4), false)
    await steps.cool()
    expect(asked).toEqual([['release', callOf(2), null]])
  })

  it('lets the chain go at the end of the run where the tenant keeps none while idle', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    steps.admitted(seatOf(2), true)
    await steps.cool()
    expect(asked).toEqual([['release', callOf(2), null]])
  })

  it('aims the chain at the idle span instead of letting it go, where the tenant asked for one', async () => {
    const { steps, asked } = hostOf({ wish: { runningMs: 2 * HOUR, idleMs: HOUR } })
    steps.admitted(seatOf(2), true)
    await steps.cool()
    expect(asked).toEqual([['keep', callOf(2), '2026-10-19T01:00:00.000Z']])
  })

  it('gives no wish where the tenant keeps no chain warm for a running run', async () => {
    expect(await hostOf({ wish: { runningMs: 0, idleMs: 0 } }).steps.wished()).toBe(undefined)
  })

  it('gives no wish where the assembly brings no warmth port, or the model keeps no chain warm', async () => {
    expect(await hostOf({}).steps.wished()).toBe(undefined)
    expect(await hostOf({ wish: RUNNING, warmth: false }).steps.wished()).toBe(undefined)
  })

  it('gives no wish where the tenant setting or the clock cannot be read', async () => {
    expect(await hostOf({ wish: 'unavailable' }).steps.wished()).toBe(undefined)
    expect(await hostOf({ wish: RUNNING, now: 'unreadable' }).steps.wished()).toBe(undefined)
  })

  it('reads what the tenant wants once for the run, and again only after a read that failed', async () => {
    const adopted = hostOf({ wish: { runningMs: 2 * HOUR, idleMs: HOUR } })
    await adopted.steps.wished()
    adopted.steps.admitted(seatOf(2), true)
    await adopted.steps.wished()
    await adopted.steps.cool()
    expect(adopted.reads.wish).toBe(1)
    const unread = hostOf({ wish: 'unavailable' })
    await unread.steps.wished()
    await unread.steps.wished()
    expect(unread.reads.wish).toBe(2)
  })

  it('asks nothing at the end of a run that kept nothing', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.cool()
    expect(asked).toEqual([])
  })
})
