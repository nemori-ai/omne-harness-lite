import { describe, expect, it } from 'vitest'
import {
  SOURCE_DOWN_TYPE,
  instantSchema,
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
import { agent, declaration, source, world } from './world.ts'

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
