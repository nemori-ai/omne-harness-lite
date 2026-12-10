import type { IntakeEntry, IntakeHost, IntakeSource } from '@omne-harness/live-contract'
import type { Bound } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'
import { INTAKE_GUEST_EXAMPLE, intakeGuestForm } from '../../../src/rows/live/guest-source.ts'

const KEY = 'notes.ticker'
/** The principal of the member who pressed call, in the tenant of the call. */
const ERIN = { acting: 'acc_erin', tenant: 'tenant-1' }

/** A clock of the test: `every` keeps its run, `tick()` runs each one once. */
function timers() {
  const runs = new Map<number, { ms: number; run: () => void }>()
  let next = 0
  return {
    timers: {
      every(ms: number, run: () => void) {
        const id = (next += 1)
        runs.set(id, { ms, run })
        return () => void runs.delete(id)
      },
    },
    tick: () => [...runs.values()].forEach(each => each.run()),
    intervals: () => [...runs.values()].map(each => each.ms),
  }
}

function context() {
  const opened: unknown[] = []
  let closed = 0
  const outbound = { fetch: async () => ({ outcome: 'done' }) }
  const bind = (principal: unknown): Bound => {
    opened.push(principal)
    return { ports: { outbound } as unknown as Bound['ports'], close: () => void (closed += 1) }
  }
  return { context: { key: KEY, plugin: 'ticker', bind }, opened, outbound, closed: () => closed }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

function hostOf() {
  const emitted: IntakeEntry[] = []
  const failed: string[] = []
  const host: IntakeHost = {
    tenant: 'tenant-1' as IntakeHost['tenant'],
    session: 'ses_1' as IntakeHost['session'],
    member: 'acc_erin',
    principal: ERIN,
    emit: entry => void emitted.push(entry),
    fail: reason => void failed.push(reason),
  }
  return { host, emitted, failed }
}

const refusal = (made: unknown): string => {
  try {
    intakeGuestForm({ intervalMs: 2000 })(made, context().context)
    return 'taken'
  } catch (error) {
    return String(error)
  }
}

describe('how the code of a tenant plugin becomes an input source of a call', () => {
  it('pulls at once and on each interval while it runs, as the member who pressed call, with the ports of their principal in the tenant; the cursor goes round; it stops when told', async () => {
    const seen: unknown[] = []
    const pull = async (input: Record<string, unknown>) => {
      seen.push(input)
      const n = (Number(input['cursor']) || 0) + 1
      return { entry: { text: `tick ${String(n)}` }, cursor: n }
    }
    const clock = timers()
    const { context: given, opened, outbound, closed } = context()
    const made = intakeGuestForm({ intervalMs: 2000, timers: clock.timers })(
      { name: KEY, label: 'Ticker', enabled: false, pull, pullEveryMs: 5000 },
      given,
    ) as IntakeSource
    const { host, emitted, failed } = hostOf()
    const stop = await made.start(host)
    await flush()
    clock.tick()
    await flush()
    const intervals = clock.intervals()
    stop()
    const afterStop = clock.intervals()
    clock.tick()
    await flush()
    expect([
      { name: made.name, label: made.label, enabled: made.enabled },
      intervals,
      afterStop,
      emitted,
      failed,
      seen.map(each => ({ ...(each as object) })),
      opened,
      closed(),
    ]).toEqual([
      { name: KEY, label: 'Ticker', enabled: false },
      [5000],
      [],
      [{ text: 'tick 1' }, { text: 'tick 2' }],
      [],
      [
        {
          principal: ERIN,
          tenant: 'tenant-1',
          session: 'ses_1',
          member: 'acc_erin',
          cursor: null,
          ports: { outbound },
        },
        {
          principal: ERIN,
          tenant: 'tenant-1',
          session: 'ses_1',
          member: 'acc_erin',
          cursor: 1,
          ports: { outbound },
        },
      ],
      [ERIN, ERIN],
      2,
    ])
  })

  it('pulls no more often than the least interval of a source, and not again while a pull is still out', async () => {
    let calls = 0
    let answer: (value: unknown) => void = () => undefined
    const pull = () =>
      new Promise(resolve => {
        calls += 1
        answer = resolve
      })
    const clock = timers()
    const made = intakeGuestForm({ intervalMs: 2000, timers: clock.timers })(
      { name: KEY, label: 'Ticker', enabled: true, pull, pullEveryMs: 100 },
      context().context,
    ) as IntakeSource
    const { host, emitted } = hostOf()
    await made.start(host)
    clock.tick()
    clock.tick()
    const whileOut = calls
    answer({ cursor: null })
    await flush()
    clock.tick()
    expect([clock.intervals(), whileOut, calls, emitted]).toEqual([[2000], 1, 2, []])
  })

  it('a pull that throws or answers no object stops the source for the call, saying why', async () => {
    const run = async (pull: () => Promise<unknown>) => {
      const made = intakeGuestForm({
        intervalMs: 2000,
        timers: timers().timers,
      })({ name: KEY, label: 'Ticker', enabled: true, pull }, context().context) as IntakeSource
      const { host, failed } = hostOf()
      await made.start(host)
      await flush()
      return failed
    }
    expect([
      await run(async () => {
        throw new Error('the feed is down')
      }),
      await run(async () => 'tick'),
    ]).toEqual([['its pull failed: the feed is down'], ['its pull answered no { entry?, cursor }']])
  })

  it('takes its member to copy as written: the member names the point and the key, and the code gives a source the form takes', async () => {
    const [line = '', marker, ...code] = INTAKE_GUEST_EXAMPLE.split('\n')
    const member = JSON.parse(line) as Record<string, string>
    const loaded = (await import(
      `data:text/javascript,${encodeURIComponent(code.join('\n'))}`
    )) as Record<string, () => unknown>
    const clock = timers()
    const made = intakeGuestForm({ intervalMs: 2000, timers: clock.timers })(
      loaded[member['export'] ?? '']?.(),
      { ...context().context, key: member['key'] ?? '' },
    ) as IntakeSource
    const { host, emitted, failed } = hostOf()
    await made.start(host)
    await flush()
    clock.tick()
    await flush()
    expect([member, marker, clock.intervals(), emitted, failed]).toEqual([
      { point: 'live.intake-sources', key: 'notes.ticker', module: 'source.js', export: 'source' },
      'source.js:',
      [5000],
      [{ text: 'tick 1' }, { text: 'tick 2' }],
      [],
    ])
  })

  it('refuses what is no source of its key, a start instead of a pull, another function, a bad interval and a bad carry', () => {
    const declared = { name: KEY, label: 'Ticker', enabled: false, pull: async () => ({}) }
    expect([
      refusal('ticker'),
      refusal({ ...declared, name: 'notes.other' }),
      refusal({ ...declared, label: '' }),
      refusal({ ...declared, enabled: 'yes' }),
      refusal({ name: KEY, label: 'Ticker', enabled: false, start: () => () => undefined }),
      refusal({ ...declared, stop: () => undefined }),
      refusal({ ...declared, pullEveryMs: 0 }),
      refusal({ ...declared, carry: 0 }),
      refusal({ ...declared, carry: 2.5 }),
      refusal(declared),
    ]).toEqual([
      'TypeError: the code gives the declaration of a source: { name, label, enabled, carry?, pull, pullEveryMs? }',
      'TypeError: the name of the source is not its key "notes.ticker"',
      'TypeError: label is no text',
      'TypeError: enabled is no boolean',
      'TypeError: pull is no function: the code of a plugin runs only while it is called, so a source of a plugin gives pull, not start',
      'TypeError: stop is a function: a source takes no function but pull',
      'TypeError: pullEveryMs is no whole number of milliseconds',
      'TypeError: carry is no whole number from 1 up',
      'TypeError: carry is no whole number from 1 up',
      'taken',
    ])
  })

  it('keeps the carry a source declares, and declares none when it names none', () => {
    const declared = { name: KEY, label: 'Ticker', enabled: false, pull: async () => ({}) }
    const form = intakeGuestForm({ intervalMs: 2000 })
    const made = (value: unknown) => form(value, context().context) as IntakeSource
    expect([made({ ...declared, carry: 3 }).carry, 'carry' in made(declared)]).toEqual([3, false])
  })
})
