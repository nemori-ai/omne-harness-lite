import { Context, type Fiber } from '@deepseek-ai/cordis'
import { CATALOG, deployment, list } from '@omne-harness/dynamis'
import { DynamisService, dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import {
  IntakeRunner,
  LegRegistry,
  type IntakeClock,
  type IntakeRunnerOptions,
} from '@omne-harness/live'
import type {
  IntakeEntry,
  IntakeHost,
  IntakeSessionPort,
  IntakeSource,
  LegRef,
} from '@omne-harness/live-contract'
import {
  declareIntakeSources,
  intakeSourcesContract,
  intakeSourcesOn,
  putIntakeSource,
} from '@omne-harness/live-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { ACCEPTED, asked, manualTimers, textOf, T1 } from './world.ts'

const CONTENT = {
  storage: 'media',
  key: 'k1',
  mediaType: 'image/png',
  bytes: '68',
  digest: 'sha256:aa',
}
const flush = async () => {
  for (let round = 0; round < 6; round += 1) await new Promise(resolve => setImmediate(resolve))
}

type Given = Readonly<{ kind: 'entry' | 'stopped'; source: string; detail: unknown }>

/** A clock the test moves; its timers run only when it does. */
function clock(): IntakeClock & Readonly<{ advance(ms: number): void }> {
  const timers = manualTimers()
  let now = 0
  return {
    now: () => now,
    after: (ms, run) => timers.after(ms, run),
    advance(ms) {
      now += ms
      timers.advance(ms)
    },
  }
}

/** A source that records each host it was given and each stop; `emit` of the last call is at hand. */
function recorded(name: string, enabled: boolean, start?: IntakeSource['start']) {
  const hosts: IntakeHost[] = []
  let stops = 0
  const source: IntakeSource = {
    name,
    label: `Label of ${name}`,
    enabled,
    start:
      start ??
      (async host => {
        hosts.push(host)
        return () => {
          stops += 1
        }
      }),
  }
  return {
    source,
    hosts,
    stops: () => stops,
    emit: (entry: IntakeEntry) => hosts.at(-1)?.emit(entry),
  }
}

/** The principal of Erin in the tenant of the call, as the caller port gives it. */
const ERIN = { acting: 'acc_erin', tenant: 'tenant-1' }
const ERIN_CALLER: IntakeRunnerOptions['caller'] = async () => ({
  account: 'acc_erin',
  principal: ERIN,
})

async function world(caller = ERIN_CALLER) {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin({ name: 'point', inject: [dynamisKey], apply: declareIntakeSources })
  const dynamis = root.get(dynamisKey) as DynamisService
  const given: Given[] = []
  const session: IntakeSessionPort = {
    entry: async ({ source, sequence, carry, entry, leg }) => {
      given.push({ kind: 'entry', source, detail: { leg: leg.leg, sequence, carry, entry } })
      return 'accepted'
    },
    stopped: async ({ source, reason }) => {
      given.push({ kind: 'stopped', source, detail: reason })
      return 'accepted'
    },
  }
  const time = clock()
  const runner = new IntakeRunner({
    read: intakeSourcesOn(dynamis, () => deployment),
    session,
    caller,
    clock: time,
  })
  const legs = new LegRegistry({ sessionInput: ACCEPTED, timers: manualTimers(), watch: runner })
  let requests = 0
  async function put(...sources: IntakeSource[]): Promise<Fiber> {
    const fiber = root.plugin({
      name: `sources-${String((requests += 1))}`,
      inject: [dynamisKey],
      apply(ctx: Context) {
        for (const source of sources) putIntakeSource(ctx, source)
      },
    })
    await fiber
    return fiber
  }
  async function call(sources?: readonly string[]) {
    requests += 1
    const reply = await legs.offer(
      asked({ request: `r${String(requests)}`, ...(sources ? { sources } : {}) }),
    )
    if (reply.kind !== 'leg') throw new Error(JSON.stringify(reply))
    const leg = reply.view.leg
    const at = { leg, tenant: leg.tenant, call: `call-${String(requests)}` }
    return {
      leg,
      async connect() {
        await legs.take(at)
        await legs.answer({ ...at, answer: 'v=0 answer' })
        await flush()
      },
      async hangUp() {
        await legs.closed({ ...at, outcome: 'completed' })
        await flush()
      },
      view: async () => await legs.recognize(asked({ request: `r${String(requests)}` })),
    }
  }
  return { root, dynamis, given, runner, legs, put, call, time }
}

const entries = (given: readonly Given[]) => given.filter(each => each.kind === 'entry')
const notes = (given: readonly Given[]) => given.filter(each => each.kind === 'stopped')
const switchOf = (leg: LegRef, source: string, on: boolean) => ({
  tenant: leg.tenant,
  leg,
  source,
  on,
})

describe('the point live.intake-sources (C401)', () => {
  it('Q1, Q2: is declared on the server tree with its title and its rules', async () => {
    const { dynamis } = await world()
    const read = list(dynamis.registry(), CATALOG, 'live.intake-sources', deployment)
    expect(read.kind === 'read' ? read.items.map(item => item.entry.item) : read).toEqual([
      intakeSourcesContract,
    ])
    expect([intakeSourcesContract.title, intakeSourcesContract.tree]).toEqual([
      '通话的输入来源',
      'server',
    ])
  })

  it('Q3, Q4: holds one source per key; a key is <domain>.<name>; the session lists each with its default', async () => {
    const { put, runner } = await world()
    await put(recorded('test.ticker', false).source, recorded('notes.screen', true).source)
    await expect(put(recorded('ticker', true).source)).rejects.toThrow('name')
    expect(await runner.sources({ tenant: textOf(T1), session: 'ses_1' })).toEqual({
      kind: 'sources',
      sources: [
        { source: 'notes.screen', label: 'Label of notes.screen', default: true, on: true },
        { source: 'test.ticker', label: 'Label of test.ticker', default: false, on: false },
      ],
    })
  })

  it('Q3: two different sources under one key are a conflict: neither starts, and the session is told', async () => {
    const { put, call, runner, given } = await world()
    const one = recorded('test.ticker', true)
    const two = recorded('test.ticker', true)
    await put(one.source)
    await put(two.source)
    const leg = await call()
    await leg.connect()
    expect([one.hosts.length, two.hosts.length]).toEqual([0, 0])
    expect(await runner.sources({ tenant: textOf(T1), session: 'ses_1' })).toEqual({
      kind: 'sources',
      sources: [{ source: 'test.ticker', conflict: true }],
    })
    expect(notes(given)).toEqual([
      {
        kind: 'stopped',
        source: 'test.ticker',
        detail: 'two different sources have this name, so neither starts',
      },
    ])
  })

  it('Q5: gives a source it starts the tenant and session of the call, the member who pressed call with their principal in the tenant, and emit, when the call connects', async () => {
    const { put, call } = await world()
    const ticker = recorded('test.ticker', true)
    await put(ticker.source)
    const leg = await call()
    await flush()
    expect(ticker.hosts).toEqual([])
    await leg.connect()
    expect(ticker.hosts).toEqual([
      {
        tenant: textOf(T1),
        session: 'ses_1',
        member: 'acc_erin',
        principal: ERIN,
        emit: expect.any(Function),
        fail: expect.any(Function),
      },
    ])
  })

  it('Q6: an entry is its text, its originals and an optional wake; each reaches the session with its source, its number and the carry its source declared', async () => {
    const { put, call, given, time } = await world()
    const ticker = recorded('test.ticker', true)
    await put(ticker.source)
    const leg = await call()
    await leg.connect()
    ticker.emit({
      text: 'tick 1',
      contents: [{ ...CONTENT, extra: 'dropped' } as typeof CONTENT],
      wake: true,
    })
    time.advance(2000)
    ticker.emit({ text: 'tick 2' })
    await flush()
    expect(entries(given)).toEqual([
      {
        kind: 'entry',
        source: 'test.ticker',
        detail: {
          leg: leg.leg.leg,
          sequence: 1,
          carry: 1,
          entry: { text: 'tick 1', contents: [CONTENT], wake: true },
        },
      },
      {
        kind: 'entry',
        source: 'test.ticker',
        detail: { leg: leg.leg.leg, sequence: 2, carry: 1, entry: { text: 'tick 2' } },
      },
    ])
  })

  it('Q6: the offer chooses which open; a person who chose nothing gets the defaults', async () => {
    const { put, call } = await world()
    const ticker = recorded('test.ticker', false)
    const screen = recorded('notes.screen', true)
    await put(ticker.source, screen.source)
    const chosen = await call(['test.ticker'])
    await chosen.connect()
    expect([ticker.hosts.length, screen.hosts.length]).toEqual([1, 0])
    await chosen.hangUp()
    const plain = await call()
    await plain.connect()
    expect([ticker.hosts.length, screen.hosts.length]).toEqual([1, 1])
  })

  it('Q7: reads the point anew for each call: a source changed between two calls is the new one in the second', async () => {
    const { put, call } = await world()
    const before = recorded('test.ticker', true)
    const fiber = await put(before.source)
    const first = await call()
    await first.connect()
    await first.hangUp()
    fiber.dispose()
    await flush()
    const after = recorded('test.ticker', true)
    await put(after.source)
    const second = await call()
    await second.connect()
    expect([before.hosts.length, after.hosts.length]).toEqual([1, 1])
    expect([before.stops(), after.stops()]).toEqual([1, 0])
  })

  it('Q7: a switch in a call holds from the next read: off stops the source, on starts it again; before the call connects it is kept', async () => {
    const { put, call, runner } = await world()
    const ticker = recorded('test.ticker', false)
    await put(ticker.source)
    const leg = await call()
    expect(await runner.switch(switchOf(leg.leg, 'test.ticker', true))).toEqual({
      kind: 'source',
      view: { source: 'test.ticker', label: 'Label of test.ticker', default: false, on: true },
    })
    await leg.connect()
    expect(ticker.hosts.length).toBe(1)
    const off = await runner.switch(switchOf(leg.leg, 'test.ticker', false))
    expect([off, ticker.stops()]).toEqual([
      {
        kind: 'source',
        view: { source: 'test.ticker', label: 'Label of test.ticker', default: false, on: false },
      },
      1,
    ])
    await runner.switch(switchOf(leg.leg, 'test.ticker', true))
    await flush()
    expect(ticker.hosts.length).toBe(2)
    expect(await runner.switch(switchOf(leg.leg, 'no.such', true))).toEqual({ kind: 'not-found' })
    await leg.hangUp()
    expect(await runner.switch(switchOf(leg.leg, 'test.ticker', true))).toEqual({
      kind: 'not-found',
    })
  })

  it('Q8: a start that throws, one that runs past its time, and one that emits no entry each stop only that source; the session is told which and why; the others and the call go on', async () => {
    const { put, call, given, time, runner } = await world()
    const thrower = recorded('test.thrower', true, async () => {
      throw new Error('no screen')
    })
    const slow = recorded('test.slow', true, () => new Promise(() => undefined))
    const wrong = recorded('test.wrong', true)
    const good = recorded('test.good', true)
    await put(thrower.source, slow.source, wrong.source, good.source)
    const leg = await call()
    await leg.connect()
    time.advance(10_000)
    await flush()
    wrong.emit({ text: '' })
    good.emit({ text: 'still here' })
    await flush()
    expect(notes(given).toSorted((a, b) => (a.source < b.source ? -1 : 1))).toEqual([
      { kind: 'stopped', source: 'test.slow', detail: 'it did not start within 10000 ms' },
      { kind: 'stopped', source: 'test.thrower', detail: 'its start failed: no screen' },
      {
        kind: 'stopped',
        source: 'test.wrong',
        detail: 'it gave no entry: the entry has neither text nor contents',
      },
    ])
    expect(wrong.stops()).toBe(1)
    expect(entries(given).map(each => each.source)).toEqual(['test.good'])
    expect(await leg.view()).toEqual({ kind: 'leg', view: { leg: leg.leg, state: 'connected' } })
    const listed = await runner.sources({ tenant: textOf(T1), session: 'ses_1' })
    expect(
      listed.kind === 'sources' ? listed.sources.map(each => 'on' in each && each.on) : listed,
    ).toEqual([true, false, false, false])
  })

  it('Q8: while who pressed call cannot be told, no source starts and the session is told why for each; the call goes on', async () => {
    const { put, call, given } = await world(async () => undefined)
    const ticker = recorded('test.ticker', true)
    const screen = recorded('notes.screen', true)
    await put(ticker.source, screen.source)
    const leg = await call()
    await leg.connect()
    expect([
      ticker.hosts,
      screen.hosts,
      notes(given).toSorted((a, b) => (a.source < b.source ? -1 : 1)),
      await leg.view(),
    ]).toEqual([
      [],
      [],
      [
        {
          kind: 'stopped',
          source: 'notes.screen',
          detail: 'the member who pressed call cannot be told now',
        },
        {
          kind: 'stopped',
          source: 'test.ticker',
          detail: 'the member who pressed call cannot be told now',
        },
      ],
      { kind: 'leg', view: { leg: leg.leg, state: 'connected' } },
    ])
  })

  it('Q8: a source that says it cannot go on is stopped in this call and the session is told why; it gives nothing after, the others go on', async () => {
    const { put, call, given, time } = await world()
    const quitter = recorded('test.quitter', true)
    const good = recorded('test.good', true)
    await put(quitter.source, good.source)
    const leg = await call()
    await leg.connect()
    await flush()
    quitter.hosts.at(-1)?.fail('the window it watched is gone')
    await flush()
    time.advance(2000)
    quitter.emit({ text: 'after it stopped' })
    good.emit({ text: 'still here' })
    await flush()
    expect([notes(given), quitter.stops(), entries(given).map(each => each.source)]).toEqual([
      [
        {
          kind: 'stopped',
          source: 'test.quitter',
          detail: 'it stopped itself: the window it watched is gone',
        },
      ],
      1,
      ['test.good'],
    ])
  })

  it('Q9: a source taken away is not started for a new call, and in a call that runs its entries are no longer taken', async () => {
    const { put, call, given, runner } = await world()
    const ticker = recorded('test.ticker', true)
    const fiber = await put(ticker.source)
    const leg = await call()
    await leg.connect()
    fiber.dispose()
    await flush()
    ticker.emit({ text: 'after it went' })
    await flush()
    expect([entries(given), runner.drops().withdrawn, ticker.stops()]).toEqual([[], 1, 1])
    await leg.hangUp()
    const next = await call()
    await next.connect()
    expect(ticker.hosts.length).toBe(1)
  })

  it('Q10: a source with one more optional member than the shape names is read as before', async () => {
    const { put, call } = await world()
    const ticker = recorded('test.ticker', true)
    await put({ ...ticker.source, describe: 'a later member' } as IntakeSource)
    const leg = await call()
    await leg.connect()
    expect(ticker.hosts.length).toBe(1)
  })
})

describe('entries only in a call (LV-9, IntakeOnlyInCall)', () => {
  it('an entry after the call ended, or while the next call has not connected, is no input and is counted', async () => {
    const { put, call, given, runner } = await world()
    const ticker = recorded('test.ticker', true)
    await put(ticker.source)
    const first = await call()
    await first.connect()
    await first.hangUp()
    ticker.emit({ text: 'after the call' })
    const second = await call()
    ticker.emit({ text: 'before the next one connected' })
    await flush()
    expect([entries(given), runner.drops().outOfCall, ticker.stops()]).toEqual([[], 2, 1])
    expect(await second.view()).toEqual({ kind: 'leg', view: { leg: second.leg, state: 'ready' } })
  })
})

describe('the rate of one source', () => {
  it('takes as many entries in a second as the interval allows and counts the rest', async () => {
    const { put, call, given, time, runner } = await world()
    const ticker = recorded('test.ticker', true)
    await put(ticker.source)
    const leg = await call()
    await leg.connect()
    for (let n = 1; n <= 10; n += 1) {
      ticker.emit({ text: `tick ${String(n)}` })
      time.advance(100)
    }
    await flush()
    const allowed = Math.ceil(1000 / 2000)
    expect([entries(given).length, runner.drops().overRate]).toEqual([allowed, 10 - allowed])
  })
})
