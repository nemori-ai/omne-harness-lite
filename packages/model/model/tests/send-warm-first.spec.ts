import { expect, it, vi } from 'vitest'
import type { WireRecord } from '@omne-harness/model-contract'
import { createWarmFirstGate } from '@omne-harness/model'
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
  expect(key).toContain(f.demand.tenant)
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
