import { describe, expect, it } from 'vitest'
import {
  GuestCallEnded,
  GuestFunction,
  type GuestCallOptions,
  type GuestModules,
  type GuestOutcome,
  type GuestValue,
} from '@omne-harness/execution-environment-contract'
import { bindPorts, type PortAnswer } from '@omne-harness/plugin-protocol'
import { entryName, guestEntry, hosted } from '@omne-harness/plugin-host-local'

type Seen = Readonly<{ args: readonly GuestValue[]; options: GuestCallOptions }>

function guestAnswering(...outcomes: GuestOutcome[]) {
  const seen: Seen[] = []
  const modules: GuestModules = {
    describe: () => ({ kind: 'ready' }),
    load: () => Promise.reject(new Error('not here')),
    async call(_handle, _fn, args, options) {
      seen.push({ args, options })
      return outcomes.shift() ?? { kind: 'closed' }
    },
    unload: async () => undefined,
  }
  const settled: string[] = []
  const calls = {
    modules,
    handle: { tenant: 't1', unit: 'u' },
    callMs: 1_000,
    now: () => 5_000,
    settled: (kind: string, hostFell: boolean) =>
      void settled.push(hostFell ? `${kind}, the host fell` : kind),
  }
  return { seen, calls, settled }
}

describe('the code of a plugin as the host calls it', () => {
  it('gathers every code module under one entry, named after its place in the list', () => {
    const entry = guestEntry(['protocol.js', 'lib/tools.js'])
    expect(new TextDecoder().decode(entry.source)).toBe(
      'export * as m0 from "./protocol.js"\nexport * as m1 from "./lib/tools.js"',
    )
    expect(entryName(['protocol.js', 'lib/tools.js'], 'lib/tools.js')).toBe('m1')
  })

  it('a function handle is an async function; the ports of the call go across the bridge, not as data', async () => {
    const { seen, calls } = guestAnswering({
      kind: 'answered',
      value: { done: true, again: new GuestFunction('u', 9) },
    })
    const fn = hosted(calls, new GuestFunction('u', 1)) as (
      ...args: unknown[]
    ) => Promise<Record<string, unknown>>
    const bound = bindPorts(
      { echo: () => () => ({ say: async () => ({ outcome: 'done', value: 'heard' }) }) as never },
      {},
    )
    const answer = await fn({ q: 1 }, { ports: bound.ports, principal: 'p' })
    expect(seen[0]?.args).toEqual([{ q: 1 }, { principal: 'p' }])
    expect(seen[0]?.options.ports).toEqual({ argument: 1, field: 'ports' })
    expect(seen[0]?.options.deadlineMs).toBe(6_000)
    expect(await seen[0]?.options.host('echo', 'say', {})).toEqual({
      outcome: 'done',
      value: 'heard',
    })
    expect(await seen[0]?.options.host('nowhere', 'say', {})).toEqual({
      outcome: 'refused',
      reason: 'there is no port nowhere',
    })
    expect(answer['done']).toBe(true)
    expect(typeof answer['again']).toBe('function')
  })

  it('a call that does not answer throws, saying how it ended; one the domain ended is not known to have done nothing', async () => {
    const { calls, settled } = guestAnswering(
      { kind: 'threw', name: 'TypeError', message: 'bad' },
      { kind: 'timed-out' },
      { kind: 'terminated' },
      { kind: 'closed' },
      { kind: 'unavailable', reason: 'no thread' },
    )
    const fn = hosted(calls, new GuestFunction('u', 1)) as () => Promise<unknown>
    const threw = await fn().catch((error: unknown) => error)
    expect(threw).not.toBeInstanceOf(GuestCallEnded)
    expect(String(threw)).toBe('Error: TypeError: bad')
    await expect(fn()).rejects.toEqual(
      new GuestCallEnded('timed-out', 'the call ran past its time limit of 1000 ms'),
    )
    await expect(fn()).rejects.toMatchObject({
      ended: 'terminated',
      message: 'the restricted domain of this tenant stopped while the call ran',
    })
    await expect(fn()).rejects.toThrow('the plugin is no longer loaded')
    await expect(fn()).rejects.toThrow('no thread')
    expect(settled).toEqual(['threw', 'timed-out', 'terminated', 'closed', 'unavailable'])
  })

  const threw: GuestOutcome = { kind: 'threw', name: 'Error', message: 'no answer' }
  const NEVER = new Promise<PortAnswer>(() => undefined)
  /** One call of a guest that asks its port once for each answer given, waits for them, and ends so. */
  async function settledAs(outcome: GuestOutcome, ...answers: (PortAnswer | typeof NEVER)[]) {
    const { calls, settled } = guestAnswering()
    const modules: GuestModules = {
      ...calls.modules,
      async call(_handle, _fn, _args, { host }) {
        const asked = answers.map(() => host('store', 'read', {}))
        await (answers.includes(NEVER) ? Promise.resolve() : Promise.all(asked))
        return outcome
      },
    }
    const left = [...answers]
    const store = () => ({ read: async () => left.shift() ?? NEVER })
    const { ports } = bindPorts({ store: () => store }, {})
    const fn = hosted({ ...calls, modules }, new GuestFunction('u', 1)) as (
      ...args: unknown[]
    ) => Promise<unknown>
    await fn({ ports }).catch(() => undefined)
    return settled
  }
  const done: PortAnswer = { outcome: 'done', value: 1 }
  const refused: PortAnswer = { outcome: 'refused', reason: 'no' }
  const unavailable: PortAnswer = { outcome: 'unavailable', reason: 'busy' }

  it.each<[string, GuestOutcome, (PortAnswer | typeof NEVER)[], string]>([
    ['threw after no port was asked', threw, [], 'threw'],
    ['threw after its port gave what it asked', threw, [done], 'threw'],
    ['threw after a port refused', threw, [refused], 'threw, the host fell'],
    ['threw after a port was unavailable', threw, [unavailable], 'threw, the host fell'],
    [
      'threw after a port did not know',
      threw,
      [{ outcome: 'unknown' }, done],
      'threw, the host fell',
    ],
    ['threw while a port had yet to answer', threw, [NEVER], 'threw'],
    ['ran past its time by itself', { kind: 'timed-out' }, [done], 'timed-out'],
    [
      'ran past its time waiting for a port',
      { kind: 'timed-out' },
      [done, NEVER],
      'timed-out, the host fell',
    ],
    [
      'answered though a port did not',
      { kind: 'answered', value: 1 },
      [unavailable],
      'answered, the host fell',
    ],
  ])('a call that %s is told so for the count', async (_name, outcome, answers, told) => {
    expect(await settledAs(outcome, ...answers)).toEqual([told])
  })
})
