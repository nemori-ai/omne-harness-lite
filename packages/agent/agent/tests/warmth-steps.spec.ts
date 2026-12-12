import { describe, expect, it } from 'vitest'
import type { ModelCallId, ModelInvocationRef } from '@omne-harness/model-contract'
import { succeed, fail } from '@omne-harness/operation-result'
import { WarmthSteps } from '../src/engine/warmth-steps.ts'
import { modelSeat } from '../src/engine/model-call.ts'
import { invocationParts } from '../src/identities.ts'
import { execution } from './journal-support.ts'
import { alice } from './loop-support.ts'

type Aimed = readonly [kind: 'keep' | 'release', call: string, until: string | null]
type Wish = Readonly<{ runningMs: number; idleMs: number }>

const NOW = '2026-10-19T00:00:00.000Z'
const HOUR = 60 * 60 * 1000
const seatOf = (call: number): ModelInvocationRef =>
  modelSeat(alice.tenant, execution(), call, 0).reference
const callOf = (call: number): string => String(invocationParts(seatOf(call), alice.tenant).call)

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

describe('the warmth a run asks of the chain it makes', () => {
  it('gives an admission the instant the tenant allows a running run, and asks the model nothing', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    expect(await steps.wished()).toEqual(UNTIL)
    await steps.admitted(seatOf(2), true)
    expect(asked).toEqual([])
  })

  it('lets the call before it go when the run is admitted another, and keeps only the last one', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.admitted(seatOf(2), true)
    await steps.admitted(seatOf(4), true)
    expect(asked).toEqual([['release', callOf(2), null]])
    await steps.cool()
    expect(asked).toEqual([
      ['release', callOf(2), null],
      ['release', callOf(4), null],
    ])
  })

  it('lets nothing go when the same call is admitted again', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.admitted(seatOf(2), true)
    await steps.admitted(seatOf(2), true)
    expect(asked).toEqual([])
  })

  it('lets the call before it go when the next one carries no wish, and keeps none', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.admitted(seatOf(2), true)
    await steps.admitted(seatOf(4), false)
    await steps.cool()
    expect(asked).toEqual([['release', callOf(2), null]])
  })

  it('lets the chain go at the end of the run where the tenant keeps none while idle', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.admitted(seatOf(2), true)
    await steps.cool()
    expect(asked).toEqual([['release', callOf(2), null]])
  })

  it('aims the chain at the idle span instead of letting it go, where the tenant asked for one', async () => {
    const { steps, asked } = hostOf({ wish: { runningMs: 2 * HOUR, idleMs: HOUR } })
    await steps.admitted(seatOf(2), true)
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
    await adopted.steps.admitted(seatOf(2), true)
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
