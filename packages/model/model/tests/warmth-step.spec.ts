import { describe, expect, it } from 'vitest'
import type { DispatchRecord } from '@omne-harness/model-contract'
import type { SendResult } from '@omne-harness/model-contract/provider'
import { createWarmth } from '../src/cache/warmth.ts'
import type { KeepAlivePolicy } from '../src/cache/keep-alive.ts'

const MINUTE = 60_000
const POLICY: KeepAlivePolicy = { marginMs: 2 * MINUTE, spareMs: 15_000, most: 3 }
const SENT = '2026-10-19T00:00:00.000Z'
const DUE_PASSED = '2026-10-19T00:59:00.000Z'
const WISH = { until: '2026-10-19T02:00:00.000Z' }

const went = (lifetime = '3600', over: Partial<DispatchRecord> = {}): DispatchRecord =>
  ({
    dispatch: 'mdisp_one',
    supplier: { adoption: { owner: 'o', name: 'n', revision: '1', digest: 'd' } },
    send: 'started',
    instants: { sent: SENT },
    materialization: {
      receipt: {
        wire: {
          prefix: {
            blocks: 4,
            whole: 'b'.repeat(64),
            tools: { blocks: 2, digest: 'a'.repeat(64) },
            system: { blocks: 2, digest: 'a'.repeat(64) },
            marks: [{ at: 4, digest: 'b'.repeat(64), lifetime }],
            bytes: '4000',
          },
          relation: { kind: 'extends' },
        },
      },
    },
    ...over,
  }) as unknown as DispatchRecord

type Told = readonly string[]

const failure = { failure: { kind: 'unavailable' as const } }
const started: SendResult = {
  kind: 'started',
  window: 'w1',
  facts: {
    [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }),
  },
} as unknown as SendResult

/** The step with every port a stub, and a note of the calls that cost something. */
function stepOf(
  options: Readonly<{
    now?: string
    phase?: string
    wish?: { until: string } | undefined
    recovery?: 'failure'
    claim?: 'failure'
    dispatches?: 'failure' | readonly DispatchRecord[]
    prepare?: 'failure' | 'refused'
    request?: 'failure'
    send?: SendResult
    policy?: KeepAlivePolicy | null
    end?: object
  }> = {},
) {
  const told: string[] = []
  // What the keep-alives of this look left behind: the next look reads them as the chain's own records.
  const sent: DispatchRecord[] = []
  const commands = {
    loadRecovery: async () =>
      options.recovery === 'failure'
        ? failure
        : {
            ok: {
              state: {
                phase: options.phase ?? 'settled',
                revision: 'r1',
                consumer: { owner: 'c' },
                ...(options.wish === undefined ? {} : { warmth: options.wish }),
              },
              initiator: { kind: 'system' },
            },
          },
    claim: async () =>
      options.claim === 'failure'
        ? failure
        : { ok: { tenant: 't', call: 'c', instance: 'i', generation: '1' } },
    dispatches: async () =>
      options.dispatches === 'failure'
        ? failure
        : { ok: [...(options.dispatches ?? [went()]), ...sent] },
    prepareDispatch: async () => {
      told.push('prepare')
      if (options.prepare === 'refused')
        return { failure: { kind: 'invalid', field: 'call', reason: 'warmth-not-wanted' } }
      return options.prepare === 'failure' ? failure : { ok: 'r2' }
    },
    loadRequest: async () => (options.request === 'failure' ? failure : { ok: { kind: 'llm' } }),
    endKeepAlive: async () => {
      told.push('end')
      return options.end === undefined ? { ok: undefined } : { failure: options.end }
    },
  }
  const instances = {
    schedule: async (input: { notBefore?: string }) => {
      told.push(`schedule ${String(input.notBefore)}`)
      return { ok: { queued: true } }
    },
  }
  const send = {
    send: async () => {
      told.push('send')
      const result = options.send ?? started
      if (result.kind === 'started')
        sent.push(
          went('3600', {
            keepAlive: true,
            instants: { sent: options.now ?? DUE_PASSED } as never,
          }),
        )
      return result
    },
  }
  const step = createWarmth({
    commands,
    send,
    clock: { now: () => options.now ?? DUE_PASSED },
    instances,
    policy: options.policy === undefined ? POLICY : options.policy,
    batchBytes: 1024,
    batchDelayMs: 0,
  } as never)
  const input = {
    principal: 'p',
    tenant: 't',
    call: 'c',
    instance: 'i',
    operation: 'o',
    continuity: {},
  }
  return {
    told: told as Told,
    run: () => step(input as never, options.wish, new AbortController().signal),
  }
}

describe('what one look at the warmth of a call does', () => {
  it('waits for the instant the chain is due at, and sends nothing before it', async () => {
    const { run, told } = stepOf({ wish: WISH, now: SENT })
    expect(await run()).toEqual({ ok: undefined })
    expect(told).toEqual(['schedule 2026-10-19T00:58:00.000Z'])
  })

  it('prepares a dispatch of its own and sends it once the instant passed', async () => {
    const { run, told } = stepOf({ wish: WISH })
    expect(await run()).toEqual({ ok: undefined })
    expect(told.slice(0, 2)).toEqual(['prepare', 'send'])
  })

  it('asks nothing of an assembly that keeps no chain warm, and nothing where the caller wants none', async () => {
    expect(await stepOf({ wish: WISH, policy: null }).run()).toEqual({ ok: undefined })
    expect(stepOf({ wish: WISH, policy: null }).told).toEqual([])
    const none = stepOf({ wish: undefined })
    expect(await none.run()).toEqual({ ok: undefined })
    expect(none.told).toEqual([])
  })

  it('asks nothing where the call cannot be read again, or is no longer settled', async () => {
    for (const options of [{ recovery: 'failure' as const }, { phase: 'running' }]) {
      const one = stepOf({ wish: WISH, ...options })
      expect(await one.run()).toEqual({ ok: undefined })
      expect(one.told).toEqual([])
    }
  })

  it('asks nothing where the caller let the chain go between the two reads', async () => {
    const one = stepOf({ wish: undefined, phase: 'settled' })
    expect(await one.run()).toEqual({ ok: undefined })
    expect(one.told).toEqual([])
  })

  it('asks nothing where the execution cannot be claimed, or the dispatches cannot be read', async () => {
    for (const options of [{ claim: 'failure' as const }, { dispatches: 'failure' as const }]) {
      const one = stepOf({ wish: WISH, ...options })
      expect(await one.run()).toEqual({ ok: undefined })
      expect(one.told).toEqual([])
    }
  })

  it('stops where the dispatch cannot be prepared, or the request cannot be read, and ends what it may have begun', async () => {
    const prepared = stepOf({ wish: WISH, prepare: 'failure' })
    expect(await prepared.run()).toEqual({ ok: undefined })
    expect(prepared.told).toEqual(['prepare', 'end'])
    const asked = stepOf({ wish: WISH, request: 'failure' })
    expect(await asked.run()).toEqual({ ok: undefined })
    expect(asked.told).toEqual(['prepare', 'end'])
  })

  it('stops without ending anything where the dispatch was refused outright', async () => {
    const one = stepOf({ wish: WISH, prepare: 'refused' })
    expect(await one.run()).toEqual({ ok: undefined })
    expect(one.told).toEqual(['prepare'])
  })

  it('takes a keep-alive that another execution ended, or that is no longer there to end, as ended', async () => {
    const ended = [
      { kind: 'denied', action: 'execution-channel' },
      { kind: 'invalid', field: 'dispatch', reason: 'not-keep-alive' },
    ]
    for (const end of ended) {
      const one = stepOf({ wish: WISH, request: 'failure', end })
      expect(await one.run()).toEqual({ ok: undefined })
      expect(one.told).toEqual(['prepare', 'end'])
    }
  })

  it('answers with the failure to end a keep-alive it gave up, before or after sending it', async () => {
    const busy = { kind: 'unavailable', dependency: 'store', diagnostic: 'busy' }
    const before = stepOf({ wish: WISH, request: 'failure', end: busy })
    expect(await before.run()).toEqual({ failure: busy })
    const after = stepOf({ wish: WISH, end: busy })
    expect(await after.run()).toEqual({ failure: busy })
    expect(after.told).toEqual(['prepare', 'send', 'end'])
  })

  it('stops where the upstream refused to start, and does not send a second time', async () => {
    const refused: SendResult = { kind: 'not-started', failure: { kind: 'unavailable' } } as never
    const one = stepOf({ wish: WISH, send: refused })
    expect(await one.run()).toEqual({ ok: undefined })
    expect(one.told.filter(each => each === 'send')).toEqual(['send'])
  })

  it('looks again after one that went out, and waits for the instant the fresh entry is due at', async () => {
    const { run, told } = stepOf({ wish: WISH })
    await run()
    // The stub keeps no answer, so reading it fails: the keep-alive is ended as lost before the next look.
    expect(told).toEqual(['prepare', 'send', 'end', 'schedule 2026-10-19T01:57:00.000Z'])
  })

  it('leaves a chain whose entry is already spent', async () => {
    const spent = [went(), went('3600', { keepAlive: true }), went('3600', { keepAlive: true })]
    const one = stepOf({ wish: WISH, dispatches: [...spent, went('3600', { keepAlive: true })] })
    expect(await one.run()).toEqual({ ok: undefined })
    expect(one.told).toEqual([])
  })
})
