import { describe, expect, it } from 'vitest'
import {
  GuestCallEnded,
  GuestFunction,
  type GuestCallOptions,
  type GuestModules,
  type GuestOutcome,
  type GuestValue,
} from '@omne-harness/execution-environment-contract'
import { bindPorts } from '@omne-harness/plugin-protocol'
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
    settled: (kind: string) => void settled.push(kind),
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
})
