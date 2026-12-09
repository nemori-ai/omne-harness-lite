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
  const answers: { entry: 'accepted' | 'refused' | 'unknown'; readable: boolean } = {
    entry: 'accepted',
    readable: true,
  }
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin({ name: 'point', inject: [dynamisKey], apply: declareIntakeSources })
  const dynamis = root.get(dynamisKey) as DynamisService
  const given: Given[] = []
  const session: IntakeSessionPort = {
    entry: async ({ source, sequence, carry, entry, leg }) => {
      given.push({ kind: 'entry', source, detail: { leg: leg.leg, sequence, carry, entry } })
      return answers.entry
    },
    stopped: async ({ source, reason }) => {
      given.push({ kind: 'stopped', source, detail: reason })
      return 'accepted'
    },
  }
  const time = clock()
  const runner = new IntakeRunner({
    read: intakeSourcesOn(dynamis, () => {
      if (!answers.readable) throw new Error('the point cannot be read now')
      return deployment
    }),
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
  return { root, dynamis, given, runner, legs, put, call, time, answers }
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

describe('give: a source hands one entry in at once, as the member in the call (C10)', () => {
  const handed = (entry: unknown, request = 'r-1', more: object = {}) => ({
    tenant: textOf(T1),
    session: 'ses_1',
    source: 'test.ticker',
    member: 'acc_erin',
    entry,
    request,
    ...more,
  })
  async function inCall(enabled = true) {
    const w = await world()
    const ticker = recorded('test.ticker', enabled)
    await w.put(ticker.source)
    const leg = await w.call()
    await leg.connect()
    return { ...w, ticker, leg }
  }

  it('takes it: the entry goes the way an emitted one goes, with the next number of its source', async () => {
    const { runner, given, leg } = await inCall()
    expect(await runner.give(handed({ text: 'now', contents: [CONTENT] }))).toEqual({
      kind: 'accepted',
    })
    expect(entries(given)).toEqual([
      {
        kind: 'entry',
        source: 'test.ticker',
        detail: {
          leg: leg.leg.leg,
          sequence: 1,
          carry: 1,
          entry: { text: 'now', contents: [CONTENT] },
        },
      },
    ])
  })

  const NO_CALL = {
    kind: 'refused',
    why: 'no-call',
    detail: 'this session has no call open that the caller is in',
  }
  const SOURCE_OFF = {
    kind: 'refused',
    why: 'source-off',
    detail: 'this source is not on in the call',
  }

  it('refuses with no-call: no call, one not connected yet, one that ended, another session, another member', async () => {
    const w = await world()
    const ticker = recorded('test.ticker', true)
    await w.put(ticker.source)
    expect(await w.runner.give(handed({ text: 'a' }))).toEqual(NO_CALL)
    const leg = await w.call()
    expect(await w.runner.give(handed({ text: 'a' }))).toEqual(NO_CALL)
    await leg.connect()
    expect(await w.runner.give(handed({ text: 'a' }, 'r-1', { session: 'ses_2' }))).toEqual(NO_CALL)
    expect(await w.runner.give(handed({ text: 'a' }, 'r-1', { member: 'acc_mallory' }))).toEqual(
      NO_CALL,
    )
    await leg.hangUp()
    expect(await w.runner.give(handed({ text: 'a' }))).toEqual(NO_CALL)
    expect(entries(w.given)).toEqual([])
  })

  it('refuses with source-off: a source not chosen, one switched off, one that stopped itself, one taken away', async () => {
    const off = await inCall(false)
    expect(await off.runner.give(handed({ text: 'a' }))).toEqual(SOURCE_OFF)
    const switched = await inCall()
    await switched.runner.switch(switchOf(switched.leg.leg, 'test.ticker', false))
    expect(await switched.runner.give(handed({ text: 'a' }))).toEqual(SOURCE_OFF)
    const failed = await inCall()
    failed.ticker.hosts.at(-1)?.fail('no more')
    expect(await failed.runner.give(handed({ text: 'a' }))).toEqual(SOURCE_OFF)
    const gone = await world()
    const ticker = recorded('test.ticker', true)
    const fiber = await gone.put(ticker.source)
    await (await gone.call()).connect()
    await fiber.dispose()
    expect(await gone.runner.give(handed({ text: 'a' }))).toEqual(SOURCE_OFF)
    expect([off, switched, failed, gone].flatMap(each => entries(each.given))).toEqual([])
  })

  it('refuses an entry of no shape with what is wrong with it, and the source goes on', async () => {
    const { runner, given, ticker } = await inCall()
    const nine = Array.from({ length: 9 }, () => CONTENT)
    expect(await runner.give(handed({ text: 'a', contents: nine }))).toEqual({
      kind: 'refused',
      why: 'invalid',
      detail: 'the entry has 9 contents; it may have at most 8',
    })
    expect(await runner.give(handed({ text: '' }, 'r-2'))).toMatchObject({ why: 'invalid' })
    expect([notes(given), ticker.stops()]).toEqual([[], 0])
    expect(await runner.give(handed({ text: 'fine' }, 'r-3'))).toEqual({ kind: 'accepted' })
  })

  it('too fast: a second entry within the least interval is told how long to wait, and is taken once it waited', async () => {
    const { runner, given, time } = await inCall()
    expect(await runner.give(handed({ text: 'one' }, 'r-1'))).toEqual({ kind: 'accepted' })
    time.advance(499.5)
    expect(await runner.give(handed({ text: 'two' }, 'r-2'))).toEqual({
      kind: 'too-fast',
      waitMs: 1501,
    })
    time.advance(1500)
    expect(await runner.give(handed({ text: 'two' }, 'r-2'))).toEqual({
      kind: 'too-fast',
      waitMs: 1,
    })
    time.advance(0.5)
    expect(await runner.give(handed({ text: 'two' }, 'r-2'))).toEqual({ kind: 'accepted' })
    expect(entries(given).map(each => (each.detail as { sequence: number }).sequence)).toEqual([
      1, 2,
    ])
  })

  it('shares the least interval with what the source emits, either way round', async () => {
    const { runner, given, time, ticker } = await inCall()
    ticker.emit({ text: 'emitted' })
    time.advance(1900)
    expect(await runner.give(handed({ text: 'handed' }))).toEqual({ kind: 'too-fast', waitMs: 100 })
    time.advance(100)
    expect(await runner.give(handed({ text: 'handed' }))).toEqual({ kind: 'accepted' })
    time.advance(1999)
    ticker.emit({ text: 'too soon' })
    await flush()
    expect([entries(given).length, runner.drops().overRate]).toEqual([2, 1])
  })

  it('the same request is the same entry: taken once, it is not handed to the session again, however soon it is asked', async () => {
    const { runner, given } = await inCall()
    expect(await runner.give(handed({ text: 'once' }, 'r-1'))).toEqual({ kind: 'accepted' })
    expect(await runner.give(handed({ text: 'once' }, 'r-1'))).toEqual({ kind: 'accepted' })
    expect(entries(given)).toHaveLength(1)
  })

  it('an answer not known: the same request goes to the session again under the same number, at once', async () => {
    const { runner, given, answers } = await inCall()
    answers.entry = 'unknown'
    expect(await runner.give(handed({ text: 'lost?' }, 'r-1'))).toEqual({ kind: 'unknown' })
    answers.entry = 'accepted'
    expect(await runner.give(handed({ text: 'lost?' }, 'r-1'))).toEqual({ kind: 'accepted' })
    expect(entries(given).map(each => (each.detail as { sequence: number }).sequence)).toEqual([
      1, 1,
    ])
  })

  it('an entry the session did not take is refused as invalid', async () => {
    const { runner, answers } = await inCall()
    answers.entry = 'refused'
    expect(await runner.give(handed({ text: 'a' }))).toEqual({
      kind: 'refused',
      why: 'invalid',
      detail: 'the session did not take the entry',
    })
  })

  it('is unavailable while who pressed call cannot be told', async () => {
    let known = true
    const w = await world(async () =>
      known ? { account: 'acc_erin', principal: ERIN } : undefined,
    )
    await w.put(recorded('test.ticker', true).source)
    const leg = await w.call()
    known = false
    expect(await w.runner.give(handed({ text: 'a' }))).toEqual(NO_CALL)
    known = true
    await leg.connect()
    known = false
    expect(await w.runner.give(handed({ text: 'a' }))).toEqual({ kind: 'unavailable' })
  })

  it('is unavailable while the sources of the tenant cannot be read', async () => {
    const { runner, given, answers } = await inCall()
    answers.readable = false
    expect(await runner.give(handed({ text: 'a' }))).toEqual({ kind: 'unavailable' })
    answers.readable = true
    expect(await runner.give(handed({ text: 'a' }))).toEqual({ kind: 'accepted' })
    expect(entries(given)).toHaveLength(1)
  })

  it('a call that ends while the caller is being told takes nothing', async () => {
    let asked = 0
    const told = Promise.withResolvers<void>()
    const w = await world(async () => {
      asked += 1
      if (asked > 1) await told.promise
      return { account: 'acc_erin', principal: ERIN }
    })
    await w.put(recorded('test.ticker', true).source)
    const leg = await w.call()
    await leg.connect()
    const pending = w.runner.give(handed({ text: 'a' }))
    await leg.hangUp()
    told.resolve()
    expect(await pending).toEqual(NO_CALL)
    expect(entries(w.given)).toEqual([])
  })
})
