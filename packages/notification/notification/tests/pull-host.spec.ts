import { describe, expect, it } from 'vitest'
import {
  SOURCE_DOWN_TYPE,
  instantSchema,
  eventTypeNameSchema,
  sourceNameSchema,
  type Instant,
  type SourceDeclaration,
  type TenantId,
  type NotificationDemand,
  type NotificationSending,
  type PullInput,
  type PulledEvent,
  type PullState,
} from '@omne-harness/notification-contract'
import {
  createDemand,
  createPullHost,
  PULL_FAILURE_LIMIT,
  PULL_FLOOR_MS,
} from '@omne-harness/notification'
import { agent, declaration, declared, source, world } from './world.ts'

const EVERY = 60_000
const PRINCIPAL = { kind: 'test-principal' }

const event = (id: string): PulledEvent => ({
  id,
  type: 'changed',
  subject: 'repo/a',
  at: instantSchema.parse('2026-11-18T05:59:00.000Z'),
  title: `Title ${id}`,
  body: `Body ${id}`,
  locator: null,
})

type Answer = (input: PullInput) => Promise<unknown>

function setup() {
  const w = world()
  const calls: PullInput[] = []
  let answer: Answer = async () => ({ events: [], cursor: null })
  let sendingDown = false
  let demandDown = false
  const sending: Pick<NotificationSending, 'send'> = {
    send: (ctx, request) =>
      sendingDown ? Promise.resolve({ kind: 'basis-unavailable' }) : w.sending.send(ctx, request),
  }
  const demand = createDemand({ store: w.store, clock: w.clock })
  const wanted: NotificationDemand['wanted'] = (...args) =>
    demandDown ? Promise.resolve('unavailable') : demand.wanted(...args)
  const reported: string[] = []
  const pulling = {
    ...declaration(),
    pullEveryMs: EVERY,
    pull: (input: PullInput) => {
      calls.push(input)
      return answer(input)
    },
  }
  const host = createPullHost({
    sources: () => [declaration(), pulling],
    demand: { wanted },
    store: w.store,
    sending,
    clock: w.clock,
    principal: PRINCIPAL,
    timeoutMs: 20,
    report: line => reported.push(line),
  })
  const look = () => host.look(w.ctx.tenant)
  const states = async () => {
    const read = await w.store.pullStates(w.ctx.tenant)
    if (read.kind !== 'read') throw new Error('states unread')
    return read.value
  }
  const subscribe = async () => {
    const done = await w.subscriptions.set(w.ctx, {
      recipient: agent('a'),
      source: 'demo.things',
      type: 'changed',
      scope: { kind: 'all' },
      level: 'weak',
      note: null,
      term: { kind: 'standing' },
    })
    if (done.kind !== 'done') throw new Error(`subscribe answered ${done.kind}`)
  }
  const inbox = async () => (await w.list(agent('a'))).map(entry => entry.identity.eventId)
  const later = (ms: number) =>
    instantSchema.parse(new Date(Date.parse(w.clock.now()) + ms).toISOString())
  return {
    w,
    host,
    calls,
    look,
    states,
    subscribe,
    inbox,
    later,
    reported,
    answer: (next: Answer) => void (answer = next),
    sendingDown: (down: boolean) => void (sendingDown = down),
    demandDown: (down: boolean) => void (demandDown = down),
  }
}

const state = (over: Partial<PullState>): PullState => ({
  source,
  cursor: null,
  failures: 0,
  nextAt: null,
  downSince: null,
  ...over,
})

describe('the host of the pulls', () => {
  it('does not pull a source nobody subscribes to, and writes nothing', async () => {
    const s = setup()
    expect([await s.look(), s.calls, await s.states()]).toEqual([null, [], []])
  })

  it('pulls once somebody subscribes: events in order into the inbox, the cursor kept, and the next pull gets it', async () => {
    const s = setup()
    await s.subscribe()
    s.answer(async () => ({ events: [event('e1'), event('e2')], cursor: 'c1' }))
    const next = s.later(EVERY)
    expect(await s.look()).toEqual(next)
    expect(s.calls).toEqual([{ principal: PRINCIPAL, tenant: s.w.ctx.tenant, cursor: null }])
    expect([await s.inbox(), await s.states()]).toEqual([
      ['e1', 'e2'],
      [state({ cursor: 'c1', nextAt: next })],
    ])
    expect(await s.look()).toEqual(next)
    expect(s.calls.length).toEqual(1)
    s.w.clock.advance(EVERY)
    s.answer(async () => ({ events: [event('e2')], cursor: 'c2' }))
    await s.look()
    expect(s.calls.map(call => call.cursor)).toEqual([null, 'c1'])
    expect([await s.inbox(), (await s.states())[0]!.cursor]).toEqual([['e1', 'e2'], 'c2'])
  })

  it('keeps the cursor when the sending cannot take an event now, and pulls the same batch again', async () => {
    const s = setup()
    await s.subscribe()
    s.answer(async input => ({ events: [event('e1')], cursor: `${input.cursor ?? 'c0'}+` }))
    s.sendingDown(true)
    await s.look()
    expect(await s.states()).toEqual([state({ nextAt: s.later(EVERY) })])
    s.sendingDown(false)
    s.w.clock.advance(EVERY)
    await s.look()
    expect(s.calls.map(call => call.cursor)).toEqual([null, null])
    expect([await s.inbox(), (await s.states())[0]!.cursor]).toEqual([['e1'], 'c0+'])
  })

  it('skips an event the sending refuses, with a line, and the pull still counts as pulled', async () => {
    const s = setup()
    await s.subscribe()
    s.answer(async () => ({ events: [{ ...event('e1'), type: 'nope' }, event('e2')], cursor: 'c' }))
    await s.look()
    expect([await s.inbox(), (await s.states())[0]!.cursor, s.reported.length]).toEqual([
      ['e2'],
      'c',
      1,
    ])
  })

  it('counts a throw, a timeout and an answer that does not read as one failure each', async () => {
    const s = setup()
    await s.subscribe()
    const bad: Answer[] = [
      async () => {
        throw new Error('down')
      },
      () => new Promise(() => {}),
      async () => ({ events: [{ id: 'x' }], cursor: 'c' }),
    ]
    const failures: number[] = []
    for (const each of bad) {
      s.answer(each)
      await s.look()
      failures.push((await s.states())[0]!.failures)
      s.w.clock.advance(PULL_FLOOR_MS * 100)
    }
    expect([failures, await s.inbox()]).toEqual([[1, 2, 3], []])
  })

  it('opens 信源断了 at the limit of failures in a row and closes it on a good pull', async () => {
    const s = setup()
    await s.subscribe()
    s.answer(async () => {
      throw new Error('down')
    })
    const opened: unknown[] = []
    for (let n = 0; n < PULL_FAILURE_LIMIT; n += 1) {
      opened.push(await s.host.troubles(s.w.ctx.tenant))
      await s.look()
      s.w.clock.advance(3_600_000)
    }
    const since = (await s.states())[0]!.downSince!
    expect(opened).toEqual(
      Array.from({ length: PULL_FAILURE_LIMIT }, () => ({ kind: 'ok', items: [] })),
    )
    expect(await s.host.troubles(s.w.ctx.tenant)).toEqual({
      kind: 'ok',
      items: [
        {
          id: `source-down:${source}`,
          source,
          type: SOURCE_DOWN_TYPE,
          subject: null,
          title: `Demo 拉不到了：连续失败 ${PULL_FAILURE_LIMIT} 次`,
          locator: null,
          since,
        },
      ],
    })
    s.answer(async () => ({ events: [], cursor: null }))
    await s.look()
    expect(await s.host.troubles(s.w.ctx.tenant)).toEqual({ kind: 'ok', items: [] })
  })

  it('answers not known for the troubles when the states cannot be read', async () => {
    const s = setup()
    s.w.store.fail('read-unavailable')
    expect(await s.host.troubles(s.w.ctx.tenant)).toEqual({ kind: 'unknown' })
  })

  it('neither pulls nor changes the state when the demand cannot be read', async () => {
    const s = setup()
    await s.subscribe()
    s.demandDown(true)
    expect([await s.look(), s.calls, await s.states()]).toEqual([null, [], []])
  })

  it('has one pull of a source in flight at a time', async () => {
    const s = setup()
    await s.subscribe()
    let release = (): void => {}
    s.answer(
      () =>
        new Promise(resolve => {
          release = () => resolve({ events: [], cursor: 'c' })
        }),
    )
    const first = s.look()
    await new Promise(resolve => setTimeout(resolve, 0))
    const second = await s.look()
    release()
    await first
    expect([s.calls.length, second]).toEqual([1, null])
  })
})

describe('the host of the pulls: what the look answers and which pulls it makes', () => {
  const nameA = sourceNameSchema.parse('demo.alpha')
  const nameB = sourceNameSchema.parse('demo.beta')
  type Wanted = Readonly<{ wanted: readonly string[]; changesAt: Instant | null }>

  function rig(
    answer: (name: string) => Wanted = () => ({ wanted: ['changed'], changesAt: null }),
  ) {
    const w = world()
    const pulled: string[] = []
    const asked: (readonly string[])[] = []
    const make = (name: typeof nameA, types = [declared()]): SourceDeclaration => ({
      ...declaration(...types),
      name,
      pullEveryMs: EVERY,
      pull: async (input: PullInput) => {
        pulled.push(`${input.tenant}:${name}`)
        return { events: [], cursor: 'c' }
      },
    })
    const wanted = (async (_tenant: TenantId, name: string, events: readonly string[]) => {
      asked.push(events)
      return answer(name)
    }) as unknown as NotificationDemand['wanted']
    const host = (
      sources: readonly SourceDeclaration[],
      sending: Pick<NotificationSending, 'send'> = w.sending,
    ) =>
      createPullHost({
        sources: () => sources,
        demand: { wanted },
        store: w.store,
        sending,
        clock: w.clock,
        principal: PRINCIPAL,
        timeoutMs: 20,
      })
    const at = (ms: number): Instant =>
      instantSchema.parse(new Date(Date.parse(w.clock.now()) + ms).toISOString())
    const place = async (name: typeof nameA, nextAt: Instant | null) => {
      await w.store.setPullState(w.ctx.tenant, { state: state({ source: name, nextAt }) })
    }
    return { w, pulled, asked, make, host, at, place }
  }

  it('answers the earliest of the next pulls and the change of the demand, and null when none waits', async () => {
    const cases: [number, number, number | null, number | null][] = [
      [200_000, 400_000, 300_000, 200_000],
      [400_000, 200_000, 300_000, 200_000],
      [400_000, 300_000, 100_000, 100_000],
      [400_000, 300_000, null, 300_000],
    ]
    const got: (Instant | null)[] = []
    for (const [aMs, bMs, change] of cases) {
      const r = rig(() => ({
        wanted: ['changed'],
        changesAt: change === null ? null : r.at(change),
      }))
      await r.place(nameA, r.at(aMs))
      await r.place(nameB, r.at(bMs))
      got.push(await r.host([r.make(nameA), r.make(nameB)]).look(r.w.ctx.tenant))
      expect(r.pulled).toEqual([])
    }
    const none = rig(() => ({ wanted: [], changesAt: null }))
    const nothing = await none.host([none.make(nameA), none.make(nameB)]).look(none.w.ctx.tenant)
    const fresh = rig(() => ({ wanted: ['changed'], changesAt: null }))
    fresh.w.clock.advance(0)
    expect([
      got.map(at => (at === null ? null : Date.parse(at) - Date.parse(fresh.w.clock.now()))),
      nothing,
    ]).toEqual([[200_000, 200_000, 100_000, 300_000], null])
  })

  it('asks the demand only about the one-off types: a person who holds only 信源断了 does not make a pull', async () => {
    const down = declared({
      name: eventTypeNameSchema.parse(SOURCE_DOWN_TYPE),
      kind: { kind: 'standing', binding: 'b' },
    } as never)
    const r = rig(() => ({ wanted: [SOURCE_DOWN_TYPE], changesAt: null }))
    const host = r.host([r.make(nameA, [declared(), down])])
    await host.look(r.w.ctx.tenant)
    expect([r.asked, r.pulled]).toEqual([[['changed']], [`${r.w.ctx.tenant}:${nameA}`]])
  })

  it('pulls every due source of a tenant once, and one source of two tenants once each', async () => {
    const r = rig()
    const both = r.host([r.make(nameA), r.make(nameB)])
    await both.look(r.w.ctx.tenant)
    const one = rig()
    const single = one.host([one.make(nameA)])
    await Promise.all([single.look('t1' as TenantId), single.look('t2' as TenantId)])
    expect([r.pulled.sort(), one.pulled.sort()]).toEqual([
      [`t1:${nameA}`, `t1:${nameB}`],
      [`t1:${nameA}`, `t2:${nameA}`],
    ])
  })

  it('stops the batch at the event whose sending throws, with the cursor untouched', async () => {
    const r = rig()
    let sent = 0
    const throwing = {
      send: async () => {
        sent += 1
        throw new Error('boom')
      },
    }
    const a: SourceDeclaration = {
      ...r.make(nameA),
      pull: async () => ({ events: [event('e1'), event('e2'), event('e3')], cursor: 'c9' }),
    }
    await r.host([a], throwing).look(r.w.ctx.tenant)
    const read = await r.w.store.pullStates(r.w.ctx.tenant)
    expect([sent, read.kind === 'read' ? read.value : read]).toEqual([
      1,
      [state({ source: nameA, cursor: null, nextAt: r.at(EVERY) })],
    ])
  })
})
