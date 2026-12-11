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
            wish: async () =>
              options.wish === 'unavailable'
                ? fail({ kind: 'unavailable' })
                : succeed(options.wish),
          },
        }),
  }
  const host = { access: alice, deps } as never
  return { steps: new WarmthSteps(host), asked }
}

const RUNNING: Wish = { runningMs: 2 * HOUR, idleMs: 0 }

describe('the warmth a run asks of the chain it makes', () => {
  it('keeps the call the reference names, until the span the tenant allows a running run', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.keep(seatOf(2))
    expect(asked).toEqual([['keep', callOf(2), '2026-10-19T02:00:00.000Z']])
  })

  it('lets the call before it go when the run asks another, and keeps only the last one', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.keep(seatOf(2))
    await steps.keep(seatOf(4))
    expect(asked.map(([kind]) => kind)).toEqual(['keep', 'release', 'keep'])
    expect(asked.map(([, call]) => call)).toEqual([callOf(2), callOf(2), callOf(4)])
  })

  it('asks the same call twice without letting it go in between', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.keep(seatOf(2))
    await steps.keep(seatOf(2))
    expect(asked.map(([kind]) => kind)).toEqual(['keep', 'keep'])
  })

  it('lets the chain go at the end of the run where the tenant keeps none while idle', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.keep(seatOf(2))
    await steps.cool()
    expect(asked.map(([kind, , until]) => [kind, until])).toEqual([
      ['keep', '2026-10-19T02:00:00.000Z'],
      ['release', null],
    ])
  })

  it('aims the chain at the idle span instead of letting it go, where the tenant asked for one', async () => {
    const { steps, asked } = hostOf({ wish: { runningMs: 2 * HOUR, idleMs: HOUR } })
    await steps.keep(seatOf(2))
    await steps.cool()
    expect(asked.map(([kind, , until]) => [kind, until])).toEqual([
      ['keep', '2026-10-19T02:00:00.000Z'],
      ['keep', '2026-10-19T01:00:00.000Z'],
    ])
  })

  it('asks nothing of a run the tenant keeps no chain warm for, and nothing at its end', async () => {
    const { steps, asked } = hostOf({ wish: { runningMs: 0, idleMs: 0 } })
    await steps.keep(seatOf(2))
    await steps.cool()
    expect(asked).toEqual([])
  })

  it('asks nothing where the assembly brings no warmth port of its own', async () => {
    const { steps, asked } = hostOf({})
    await steps.keep(seatOf(2))
    await steps.cool()
    expect(asked).toEqual([])
  })

  it('asks nothing where the model keeps no chain warm', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING, warmth: false })
    await steps.keep(seatOf(2))
    await steps.cool()
    expect(asked).toEqual([])
  })

  it('asks nothing where the tenant setting cannot be read', async () => {
    const { steps, asked } = hostOf({ wish: 'unavailable' })
    await steps.keep(seatOf(2))
    expect(asked).toEqual([])
  })

  it('lets the chain go where the clock cannot be read: no instant, no wish', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING, now: 'unreadable' })
    await steps.keep(seatOf(2))
    expect(asked.map(([kind, , until]) => [kind, until])).toEqual([['release', null]])
  })

  it('asks nothing at the end of a run that kept nothing', async () => {
    const { steps, asked } = hostOf({ wish: RUNNING })
    await steps.cool()
    expect(asked).toEqual([])
  })
})
