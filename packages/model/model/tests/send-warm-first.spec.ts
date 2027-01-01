import { describe, expect, it, vi } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { WireRecord } from '@omne-harness/model-contract'
import { createWarmFirstGate } from '@omne-harness/model'
import { identity, unbox } from './memory-fixture.ts'
import { collect, sendFixture, signal } from './send-fixture.ts'

const LAYERS = { blocks: 2, digest: 'a'.repeat(64) }
const wire = (relation: WireRecord['relation']): WireRecord => ({
  prefix: {
    blocks: 4,
    whole: 'b'.repeat(64),
    tools: LAYERS,
    system: LAYERS,
    marks: [],
    bytes: '4000',
  },
  relation,
})
const FIRST = wire({ kind: 'first', why: 'declared' })

function gate() {
  const wakes: (() => void)[] = []
  const reports: string[] = []
  const made = createWarmFirstGate({
    limitMs: 5_000,
    now: () => Date.now(),
    sleep: (_ms, stop) =>
      new Promise<void>((wake, fail) => {
        wakes.push(wake)
        stop.addEventListener('abort', () => fail(new Error('stopped')), { once: true })
      }),
    report: event => reports.push(event.kind),
  })
  return { made, reports, limit: () => wakes.splice(0).forEach(wake => wake()) }
}
const tick = () => new Promise(done => setImmediate(done))
async function settled<T>(pending: Promise<T>): Promise<boolean> {
  let done = false
  void pending.then(() => (done = true))
  for (let turn = 0; turn < 20; turn += 1) await tick()
  return done
}

it('holds a second first request of the same beginning until the response of the first has started', async () => {
  const f = await sendFixture({ wire: FIRST })
  const { made } = gate()
  const sender = f.makeSender({ warmFirst: made })
  const first = await sender.send(f.demand, signal())
  if (first.kind !== 'started') throw new Error('send fixture')
  const second = sender.send(await f.additionalDemand(), signal())
  expect(await settled(second)).toBe(false)
  expect(f.counts().starts).toBe(1)
  // The first fact of the answer is the response having started: the one held goes.
  const facts = first.facts[Symbol.asyncIterator]()
  await facts.next()
  const started = await second
  expect(started.kind).toBe('started')
  expect(f.counts().starts).toBe(2)
  await facts.return?.()
  if (started.kind === 'started') await collect(started.facts)
})

it('holds no request of one tenant for the same beginning of another tenant', async () => {
  const { made } = gate()
  const one = await sendFixture({ wire: FIRST })
  const other = await sendFixture({ wire: FIRST, scope: identity('6') })
  expect(other.demand.tenant).not.toEqual(one.demand.tenant)
  const first = await one.makeSender({ warmFirst: made }).send(one.demand, signal())
  const sender = other.makeSender({ warmFirst: made })
  const pending = sender.send(other.demand, signal())
  expect(await settled(pending)).toBe(true)
  // The gate is the one that holds: a second request of the other tenant waits for its own first.
  const behind = sender.send(await other.additionalDemand(), signal())
  expect(await settled(behind)).toBe(false)
  for (const sent of [first, await pending]) if (sent.kind === 'started') await collect(sent.facts)
  const last = await behind
  if (last.kind === 'started') await collect(last.facts)
})

it('changes neither the request it held nor the identity and the record of its call', async () => {
  /** Sends two requests of one beginning, the second while the first is out; what the second was sent as, and its record. */
  const second = async (held: boolean) => {
    const f = await sendFixture({ wire: FIRST })
    const given: unknown[] = []
    const resources: typeof f.resources = {
      async acquire(demand) {
        const got = await f.resources.acquire(demand)
        if ('failure' in got) return got
        const { transport } = got.ok
        return {
          ok: {
            ...got.ok,
            transport: {
              prepare(...input: Parameters<typeof transport.prepare>) {
                given.push(structuredClone(input))
                return transport.prepare(...input)
              },
            },
          },
        } as typeof got
      },
    }
    const sender = f.makeSender({ resources, ...(held && { warmFirst: gate().made }) })
    const first = await sender.send(f.demand, signal())
    const demand = await f.additionalDemand()
    const pending = sender.send(demand, signal())
    expect(await settled(pending)).toBe(!held)
    if (first.kind === 'started') await collect(first.facts)
    const sent = await pending
    if (sent.kind === 'started') await collect(sent.facts)
    const records = unbox(await f.dependencies.commands.dispatches(demand))
    expect(records.map(record => record.dispatch)).toEqual([demand.dispatch])
    expect(given.length).toBe(2)
    return JSON.parse(
      // Both are made anew in every run: the id of the dispatch and the operation that wrote its intent.
      JSON.stringify({ given: given[1], records })
        .replaceAll(demand.dispatch, 'the-dispatch')
        .replaceAll(/mop_[0-9a-f-]{36}/gu, 'the-intent'),
    ) as unknown
  }
  const held = await second(true)
  expect(held).toEqual(await second(false))
  expect(held).toMatchObject({ records: [{ send: 'started' }] })
})

const at = (blocks: number, mark: string) => ({ blocks, digest: mark.repeat(64) })
/** The receipt of a question on an opening: explicit upstreams have a mark at its end, beside the mark of the system that is not kept, automatic ones a lifetime of their own. */
const opened = (material: string, way: 'explicit' | 'automatic'): WireRecord => ({
  ...FIRST,
  prefix: {
    ...FIRST.prefix,
    marks:
      way === 'explicit'
        ? [
            { at: 2, digest: LAYERS.digest, lifetime: '0' },
            { at: 3, digest: material.repeat(64), lifetime: '3600' },
          ]
        : [],
  },
  opening: at(3, material),
  ...(way === 'automatic' ? { kept: '1200' } : {}),
})

describe.each(['explicit', 'automatic'] as const)('several questions on one opening, %s', way => {
  /** Sends four questions on one material at once; answers how many left before any was answered. */
  async function together(made: ReturnType<typeof gate>['made'], material: string) {
    const f = await sendFixture({ wire: opened(material, way) })
    const sender = f.makeSender({ warmFirst: made })
    const demands = [f.demand]
    for (let index = 1; index < 4; index += 1)
      demands.push(await f.additionalDemand(`other-${String(index)}`))
    const sent = demands.map(demand => sender.send(demand, signal()))
    for (let turn = 0; turn < 40; turn += 1) await tick()
    const before = f.counts().starts
    const finish = async () => {
      for (const each of sent) {
        const went = await each
        if (went.kind === 'started') await collect(went.facts)
      }
    }
    return { before, finish, starts: () => f.counts().starts }
  }

  it('lets one of a cold batch write it, though the same system was warm with another material', async () => {
    const { made } = gate()
    const first = await together(made, 'c')
    expect(first.before).toBe(1)
    await first.finish()
    const other = await together(made, 'd')
    expect(other.before).toBe(1)
    await other.finish()
    expect(other.starts()).toBe(4)
  })

  it('holds nobody once the material is written and lives', async () => {
    const { made } = gate()
    await (await together(made, 'c')).finish()
    const again = await together(made, 'c')
    expect(again.before).toBe(4)
    await again.finish()
  })

  it('lets one more go for each wait that ran out, never all of them', async () => {
    const { made, limit } = gate()
    const batch = await together(made, 'c')
    const left: number[] = [batch.before]
    for (let round = 0; round < 2; round += 1) {
      limit()
      for (let turn = 0; turn < 40; turn += 1) await tick()
      left.push(batch.starts())
    }
    expect(left).toEqual([1, 2, 3])
    await batch.finish()
    expect(batch.starts()).toBe(4)
  })
})

it('lets one of a batch on new material write it, though the system alone was kept before it', async () => {
  const { made } = gate()
  const kept: WireRecord = {
    ...FIRST,
    prefix: { ...FIRST.prefix, marks: [{ at: 2, digest: LAYERS.digest, lifetime: '3600' }] },
    opening: LAYERS,
  }
  for (const [wired, others] of [
    [kept, 0],
    [opened('c', 'explicit'), 1],
  ] as const) {
    const f = await sendFixture({ wire: wired })
    const sender = f.makeSender({ warmFirst: made })
    const first = await sender.send(f.demand, signal())
    const second = others === 0 ? null : sender.send(await f.additionalDemand(), signal())
    if (second !== null) expect(await settled(second)).toBe(false)
    if (first.kind === 'started') await collect(first.facts)
    const went = await second
    if (went?.kind === 'started') await collect(went.facts)
  }
})

it('does not hold a request with nothing at its beginning that could come again', async () => {
  const empty = at(0, 'e')
  const bare = { ...FIRST, prefix: { ...FIRST.prefix, tools: empty, system: empty } }
  const f = await sendFixture({ wire: bare })
  const sender = f.makeSender({ warmFirst: gate().made })
  const first = await sender.send(f.demand, signal())
  const second = await sender.send(await f.additionalDemand(), signal())
  expect([first.kind, second.kind]).toEqual(['started', 'started'])
  if (first.kind === 'started') await collect(first.facts)
  if (second.kind === 'started') await collect(second.facts)
})

it('neither holds a batch nor takes its submission for an answer', async () => {
  const f = await sendFixture({ wire: FIRST })
  const told = { enter: vi.fn(() => Promise.resolve()), started: vi.fn(), ended: vi.fn() }
  const sender = f.makeSender({ warmFirst: told })
  const sent = await sender.send({ ...f.demand, batch: true }, signal())
  if (sent.kind === 'started') await collect(sent.facts)
  expect([told.enter, told.started, told.ended].map(each => each.mock.calls.length)).toEqual([
    0, 0, 0,
  ])
})

it('lets the held request go when the first one ended with no response, and when its wait ran out', async () => {
  const f = await sendFixture({ wire: FIRST })
  const { made } = gate()
  const sender = f.makeSender({ warmFirst: made })
  const first = await sender.send(f.demand, signal())
  if (first.kind !== 'started') throw new Error('send fixture')
  const second = sender.send(await f.additionalDemand(), signal())
  expect(await settled(second)).toBe(false)
  await first.facts[Symbol.asyncIterator]().return?.()
  const took = await second
  expect([took.kind, f.counts().starts]).toEqual(['started', 2])
  if (took.kind === 'started') await took.facts[Symbol.asyncIterator]().return?.()

  const g = await sendFixture({ wire: FIRST })
  const other = gate()
  const again = g.makeSender({ warmFirst: other.made })
  const leading = await again.send(g.demand, signal())
  const waiting = again.send(await g.additionalDemand(), signal())
  expect(await settled(waiting)).toBe(false)
  other.limit()
  const went = await waiting
  expect([went.kind, g.counts().starts]).toEqual(['started', 2])
  if (leading.kind === 'started') await collect(leading.facts)
  if (went.kind === 'started') await collect(went.facts)
})

it('holds no request that continues a chain, and none whose receipt has no fingerprint', async () => {
  for (const given of [wire({ kind: 'extends' }), undefined]) {
    const f = await sendFixture(given === undefined ? {} : { wire: given })
    const { made } = gate()
    const sender = f.makeSender({ warmFirst: made })
    const first = await sender.send(f.demand, signal())
    const second = await sender.send(await f.additionalDemand(), signal())
    expect([first.kind, second.kind, f.counts().starts]).toEqual(['started', 'started', 2])
    if (first.kind === 'started') await collect(first.facts)
    if (second.kind === 'started') await collect(second.facts)
  }
})

it('starts the request all the same when the gate fails, and asks the gate once for one send', async () => {
  const f = await sendFixture({ wire: FIRST })
  const enter = vi.fn(() => Promise.reject(new Error('gate broke')))
  const broken = { enter, started: vi.fn(), ended: vi.fn() }
  const sender = f.makeSender({ warmFirst: broken })
  const sent = await sender.send(f.demand, signal())
  expect([sent.kind, f.counts().starts, enter.mock.calls.length]).toEqual(['started', 1, 1])
  if (sent.kind === 'started') await collect(sent.facts)
  expect(broken.started).toHaveBeenCalledTimes(1)
  expect(broken.ended).not.toHaveBeenCalled()
})

it('tells the gate that a first request ended with no response when it is closed before any fact of an answer', async () => {
  const f = await sendFixture({ wire: FIRST, facts: [{ kind: 'response', request: null }] })
  const told = { enter: vi.fn(() => Promise.resolve()), started: vi.fn(), ended: vi.fn() }
  const sender = f.makeSender({ warmFirst: told })
  const sent = await sender.send(f.demand, signal())
  if (sent.kind !== 'started') throw new Error('send fixture')
  // The upstream answered with headers and nothing of an answer: that is no response that wrote an entry.
  await collect(sent.facts)
  expect([told.started.mock.calls.length, told.ended.mock.calls.length]).toEqual([0, 1])
  const [key, member] = told.enter.mock.calls[0] as unknown as [string, string]
  expect(told.ended).toHaveBeenCalledWith(key, member)
  expect(key).toContain(LAYERS.digest)
  const tenant = tenantCodec.encode(f.demand.tenant)
  if (!tenant.ok) throw new Error('fixture tenant')
  expect(key).toContain(tenant.value)
  expect(member).toBe(f.demand.dispatch)
})

it('asks the gate once for a send that comes again after the wait before its start refused it', async () => {
  const f = await sendFixture({ wire: FIRST })
  const told = { enter: vi.fn(() => Promise.resolve()), started: vi.fn(), ended: vi.fn() }
  let refuse = true
  const sender = f.makeSender({
    warmFirst: told,
    beforeStart: () => (refuse ? Promise.reject(new Error('not on disk')) : Promise.resolve()),
  })
  expect((await sender.send(f.demand, signal())).kind).toBe('unknown')
  refuse = false
  const again = await sender.send(f.demand, signal())
  expect([again.kind, told.enter.mock.calls.length]).toEqual(['started', 1])
  if (again.kind === 'started') await collect(again.facts)
})
