import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { instantAt } from '@omne-harness/tool-contract/testing'
import { createToolSweep } from '@omne-harness/tool'
import { readAccount } from '../src/ledger-reads.ts'
import { recordKey } from '../src/ledger-store.ts'
import { sealedText, settlementFixture } from './settlement-values.ts'
import { auditQueues } from './start-values.ts'
import {
  callId,
  configuration,
  evidence,
  ok,
  operationId,
  principalB,
  tenantB,
  text,
} from './runtime-values.ts'

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(async () => {
  vi.useRealTimers()
  await auditQueues()
})

const G = configuration().offloading.orphanGraceMs
const CALL_DUE = 'call'

type Fixture = Awaited<ReturnType<typeof settlementFixture>>
const msOf = (instant: string) => Date.parse(instant) - Date.parse(instantAt(0))

async function due(f: Fixture) {
  const read = await f.harness.memory.due(f.access.tenant, instantAt(10 ** 9), 20)
  if (read.kind !== 'complete') throw new Error('due index unreadable')
  return read.entries.map(entry => `${entry.key}@${String(msOf(entry.dueAt))}`)
}

async function acknowledge(f: Fixture, operation = 'ack') {
  const recovery = await f.load()
  if (recovery.result === null) throw new Error('fixture has no result')
  const owed = recovery.state.delivery
  if (owed?.kind !== 'pending') throw new Error(`the delivery is ${String(owed?.kind)}`)
  return f.ledger.commands.releaseDelivery({
    ...f.access,
    operation: operationId(operation),
    result: recovery.result.version,
    delivery: owed.delivery,
    consumer: owed.consumer,
    evidence: { kind: 'retained', custody: evidence('kept', owed.consumer.owner) },
  })
}

const offloaded = () =>
  settlementFixture({
    value: async (ledger, access) => {
      const sealed = await sealedText(ledger, access, 'the linked body')
      return {
        content: [text('content', 'Answer: 42')],
        data: { kind: 'none' },
        attachments: [],
        original: { kind: 'offloaded', source: sealed.source, summary: [text('summary', 'brief')] },
      }
    },
  })

it('Ack: the release of an inline result schedules the call domain at now + G', async () => {
  const f = await settlementFixture()
  ok(await f.preserve())
  expect(await due(f)).toEqual([])
  const now = msOf(f.bodies.clock.now())
  expect(ok(await acknowledge(f)).kind).toBe('released')
  expect(await due(f)).toEqual([`${CALL_DUE}@${String(now + G)}`])
})

it('Ack: with an offloaded body the call domain is due at the expiry of the body when that is later', async () => {
  const f = await offloaded()
  ok(await f.preserve())
  const page = await f.resultPage()
  if (page.value.original.kind !== 'offloaded') throw new Error('expected an offloaded result')
  const expiry = msOf(page.value.original.retention.expiresAt)
  expect(expiry).toBeGreaterThan(msOf(f.bodies.clock.now()) + G)
  ok(await acknowledge(f))
  expect(await due(f)).toContain(`${CALL_DUE}@${String(expiry)}`)
})

type HostAnswer = 'removed' | 'held'

async function quiesce(f: Fixture) {
  const domain = { kind: 'call' as const, tenant: f.access.tenant, call: f.access.call }
  const read = await f.harness.memory.read(domain)
  if (read.kind !== 'complete') throw new Error('fixture store unreadable')
  const tasks = read.records.flatMap(record => (record.kind === 'task' ? [record] : []))
  await f.harness.memory.commit({
    domain,
    expected: read.revision,
    revision: `${String(Number(read.revision) + 1)}` as never,
    writes: tasks.map(record => ({ kind: 'delete' as const, key: recordKey(record) })),
  })
}

function sweeper(f: Fixture, host: HostAnswer[] = []) {
  const asked: string[] = []
  const sweep = createToolSweep(f.harness.memory, f.bodies, 4, {
    graceMs: G,
    hostRecords: (_tenant, call) => {
      asked.push(call)
      return Promise.resolve({ ok: host.shift() ?? 'removed' })
    },
  })
  return { asked, run: (ms: number) => sweep.sweep(f.access.tenant, instantAt(ms), 10).then(ok) }
}

it('Sweep: nothing before the instant; at the instant the domain is dropped with its due entry, after the host let its records go', async () => {
  const f = await settlementFixture()
  ok(await f.preserve())
  const now = msOf(f.bodies.clock.now())
  ok(await acknowledge(f))
  await quiesce(f)
  const s = sweeper(f)
  expect(await s.run(now + G - 1)).toEqual({ reclaimed: 0, removed: 0 })
  expect((await f.records()).length).toBeGreaterThan(0)
  expect(await s.run(now + G)).toEqual({ reclaimed: 0, removed: 1 })
  expect(s.asked).toEqual([f.access.call])
  expect(await f.records()).toEqual([])
  expect(await due(f)).toEqual([])
  const read = await f.harness.memory.read({
    kind: 'call',
    tenant: f.access.tenant,
    call: f.access.call,
  })
  expect(read).toMatchObject({ kind: 'complete', revision: '0' })
  expect(await s.run(now + G)).toEqual({ reclaimed: 0, removed: 0 })
  const usage = await f.harness.memory.usage({
    tenant: f.access.tenant,
    range: null,
    consumer: null,
    order: 'ascending',
    after: null,
    limit: 10,
  })
  expect(usage).toMatchObject({
    kind: 'page',
    facts: [{ call: f.access.call, account: { revision: '1', receipt: 'received' } }],
  })
})

it('Sweep: the account of a call reads the same by the call after its records are gone, and nobody else reads it', async () => {
  const f = await settlementFixture()
  ok(await f.preserve())
  const now = msOf(f.bodies.clock.now())
  ok(await acknowledge(f))
  await quiesce(f)
  const before = ok(await f.ledger.reads.account(f.access))
  const reads = f.harness.memory.reads
  ok(await f.ledger.reads.account(f.access))
  expect(f.harness.memory.reads - reads).toBe(1)
  expect(await sweeper(f).run(now + G)).toEqual({ reclaimed: 0, removed: 1 })
  expect(await f.records()).toEqual([])
  expect(ok(await f.ledger.reads.account(f.access))).toEqual(before)
  const unknown = { failure: { kind: 'invalid', field: 'call', reason: 'unknown-call' } }
  expect(await f.ledger.reads.account({ ...f.access, call: callId('never-made') })).toEqual(unknown)
  const denied = { failure: { kind: 'denied', action: 'account' } }
  expect(await f.ledger.reads.account({ ...f.access, tenant: tenantB })).toEqual(denied)
  const theirs = { ...f.access, principal: principalB, tenant: tenantB }
  expect(await f.ledger.reads.account(theirs)).toEqual(unknown)
})

it('a call whose record is there is not looked up among the usage rows, whether or not it has an account', async () => {
  const usage = vi.fn()
  const at = { tenant: tenantB, call: callId('c') }
  const call = {} as never
  const account = { value: 'its account' } as never
  expect(await readAccount({ call, accounts: [account] }, { usage }, at)).toEqual({
    ok: 'its account',
  })
  expect(await readAccount({ call, accounts: [] }, { usage }, at)).toEqual({
    failure: { kind: 'invalid', field: 'call', reason: 'no-account' },
  })
  expect(usage).not.toHaveBeenCalled()
})

it('a swept call whose usage row cannot be read has an account nobody can tell, not none', async () => {
  const usage = () => Promise.resolve({ kind: 'unavailable', diagnostic: 'down' } as const)
  const at = { tenant: tenantB, call: callId('c') }
  expect(await readAccount({ call: null, accounts: [] }, { usage }, at)).toEqual({
    failure: { kind: 'unavailable', dependency: 'ledger-store', diagnostic: 'down' },
  })
})

it('Sweep: the bytes of an offloaded body leave the body store before the domain is dropped', async () => {
  const f = await offloaded()
  ok(await f.preserve())
  const page = await f.resultPage()
  if (page.value.original.kind !== 'offloaded') throw new Error('expected an offloaded result')
  const ref = { tenant: f.access.tenant, call: f.access.call, body: page.value.original.bodyId }
  ok(await acknowledge(f))
  await quiesce(f)
  const expiry = msOf(page.value.original.retention.expiresAt)
  const s = sweeper(f)
  expect((await f.bodies.store.read(ref, { first: 0, count: 1 })).kind).toBe('found')
  await s.run(expiry - 1)
  expect((await f.bodies.store.read(ref, { first: 0, count: 1 })).kind).toBe('found')
  const swept = await s.run(expiry)
  expect(swept).toEqual({ reclaimed: 1, removed: 1 })
  expect((await f.bodies.store.read(ref, { first: 0, count: 1 })).kind).toBe('absent')
  expect(await f.records()).toEqual([])
  expect(await due(f)).toEqual([])
})

it('Postpone: while the host holds records of the call the domain stays and is due again at now + G', async () => {
  const f = await settlementFixture()
  ok(await f.preserve())
  const now = msOf(f.bodies.clock.now())
  ok(await acknowledge(f))
  await quiesce(f)
  const s = sweeper(f, ['held'])
  expect(await s.run(now + G)).toEqual({ reclaimed: 0, removed: 0 })
  expect((await f.records()).length).toBeGreaterThan(0)
  expect(await due(f)).toEqual([`${CALL_DUE}@${String(now + 2 * G)}`])
  expect(await s.run(now + 2 * G)).toEqual({ reclaimed: 0, removed: 1 })
  expect(await f.records()).toEqual([])
})

const noted = { state: 'blocked', diagnostic: 'whatever it says' } as const
const source = (reason: string) => ({
  kind: 'facts',
  state: 'blocked',
  diagnostic: `settled-facts-source-${reason}`,
})
it.each([
  ['a blocked clock, a note about the timing,', { kind: 'clock', ...noted }, 'removed'],
  ['a blocked facts task whose source has ended', source('ended'), 'removed'],
  ['a withdrawal the decision owner refused', { kind: 'wait-registration', ...noted }, 'removed'],
  ['a blocked facts task whose source was not reached', source('unavailable'), 'kept'],
  [
    'a settle task that waits for what lives in an environment',
    { kind: 'settle', ...noted },
    'kept',
  ],
  ['a release the environment refused', { kind: 'release', ...noted }, 'kept'],
  ['a facts task that goes on', { kind: 'facts', state: 'pending', diagnostic: null }, 'kept'],
])('Sweep: %s leaves the domain %#: %j is %s', async (_what, task, left) => {
  const f = await settlementFixture()
  ok(await f.preserve())
  const now = msOf(f.bodies.clock.now())
  ok(await acknowledge(f))
  await quiesce(f)
  const domain = { kind: 'call' as const, tenant: f.access.tenant, call: f.access.call }
  const read = await f.harness.memory.read(domain)
  if (read.kind !== 'complete') throw new Error('fixture store unreadable')
  const call = read.records.find(record => record.kind === 'call')
  if (call?.kind !== 'call') throw new Error('fixture call missing')
  const { admission: operation, state } = call.call
  const record = { kind: 'task', task: { ...task, operation, basis: state.source } }
  await f.harness.memory.commit({
    domain,
    expected: read.revision,
    revision: `${String(Number(read.revision) + 1)}` as never,
    writes: [{ kind: 'put', record: record as never }],
  })
  const removed = left === 'removed' ? 1 : 0
  expect(await sweeper(f).run(now + G)).toEqual({ reclaimed: 0, removed })
  expect((await f.records()).length > 0).toBe(left === 'kept')
})

it('Postpone: a domain with a pending task is not dropped, and the host is not asked', async () => {
  const f = await settlementFixture()
  ok(await f.preserve())
  const now = msOf(f.bodies.clock.now())
  ok(await acknowledge(f))
  expect((await f.records()).some(record => record.kind === 'task')).toBe(true)
  const s = sweeper(f)
  expect(await s.run(now + G)).toEqual({ reclaimed: 0, removed: 0 })
  expect(s.asked).toEqual([])
  expect((await f.records()).length).toBeGreaterThan(0)
  expect(await due(f)).toEqual([`${CALL_DUE}@${String(now + 2 * G)}`])
})

it('LateOperation: a query in a domain without the call writes an exclusion that is due at now + G, and the sweep drops it', async () => {
  const f = await settlementFixture()
  ok(await f.preserve())
  const now = msOf(f.bodies.clock.now())
  ok(await acknowledge(f))
  await quiesce(f)
  const s = sweeper(f)
  expect((await s.run(now + G)).removed).toBe(1)
  const answer = await f.ledger.reads.operation({ ...f.access, operation: operationId('late') })
  expect(answer).toEqual({ ok: { kind: 'not-committed' } })
  expect((await f.records()).map(record => record.kind)).toEqual(['exclusion'])
  expect(await due(f)).toEqual([`${CALL_DUE}@${String(now + G)}`])
  expect(s.asked).toHaveLength(1)
  expect((await s.run(now + G)).removed).toBe(1)
  expect(s.asked).toHaveLength(1)
  expect(await f.records()).toEqual([])
  expect(await due(f)).toEqual([])
})

it('LateOperation: a negative answer in a domain that holds the call schedules nothing', async () => {
  const f = await settlementFixture()
  ok(await f.preserve())
  await f.ledger.reads.operation({ ...f.access, operation: operationId('unknown') })
  expect((await f.records()).some(record => record.kind === 'exclusion')).toBe(true)
  expect(await due(f)).toEqual([])
})

async function rewriteCall(f: Fixture, change: (state: Record<string, unknown>) => object) {
  const domain = { kind: 'call' as const, tenant: f.access.tenant, call: f.access.call }
  const read = await f.harness.memory.read(domain)
  if (read.kind !== 'complete') throw new Error('fixture store unreadable')
  const found = read.records.find(record => record.kind === 'call')
  if (found?.kind !== 'call') throw new Error('fixture call missing')
  const state = change(found.call.state as unknown as Record<string, unknown>)
  await f.harness.memory.commit({
    domain,
    expected: read.revision,
    revision: `${String(Number(read.revision) + 1)}` as never,
    writes: [{ kind: 'put', record: { kind: 'call', call: { ...found.call, state } as never } }],
  })
}

async function dueCall() {
  const f = await settlementFixture()
  ok(await f.preserve())
  const now = msOf(f.bodies.clock.now())
  ok(await acknowledge(f))
  await quiesce(f)
  return { f, at: now + G }
}

it.each([
  [
    'a delivery version that is still owed',
    (state: Record<string, unknown>) => ({
      ...state,
      supplements: [{ delivery: { kind: 'pending' } }],
    }),
  ],
  [
    'a call that is not settled',
    (state: Record<string, unknown>) => ({ ...state, phase: 'running' }),
  ],
])('Postpone: %s keeps the domain, and the host is not asked', async (_name, change) => {
  const { f, at } = await dueCall()
  await rewriteCall(f, change)
  const s = sweeper(f)
  expect(await s.run(at)).toEqual({ reclaimed: 0, removed: 0 })
  expect(s.asked).toEqual([])
  expect(await due(f)).toEqual([`${CALL_DUE}@${String(at + G)}`])
})

it('Postpone: a blocked task that is not the clock note is a duty and keeps the domain', async () => {
  const { f, at } = await dueCall()
  const domain = { kind: 'call' as const, tenant: f.access.tenant, call: f.access.call }
  const read = await f.harness.memory.read(domain)
  if (read.kind !== 'complete') throw new Error('fixture store unreadable')
  await f.harness.memory.commit({
    domain,
    expected: read.revision,
    revision: `${String(Number(read.revision) + 1)}` as never,
    writes: [
      {
        kind: 'put',
        record: {
          kind: 'task',
          task: { kind: 'release', operation: operationId('cleanup'), state: 'blocked' } as never,
        },
      },
    ],
  })
  const s = sweeper(f)
  expect(await s.run(at)).toEqual({ reclaimed: 0, removed: 0 })
  expect(s.asked).toEqual([])
})

it('Postpone: a host that cannot tell of its records of a call is asked again later, and that is said', async () => {
  const { f, at } = await dueCall()
  const failure = { kind: 'unavailable' as const, dependency: 'host', diagnostic: 'down' }
  const untold = vi.fn()
  const sweep = createToolSweep(f.harness.memory, f.bodies, 4, {
    graceMs: G,
    hostRecords: () => Promise.resolve({ failure }),
    untold,
  })
  expect(ok(await sweep.sweep(f.access.tenant, instantAt(at), 10))).toEqual({
    reclaimed: 0,
    removed: 0,
  })
  expect(untold.mock.calls).toEqual([[f.access.call, failure]])
  expect((await f.records()).length).toBeGreaterThan(0)
  expect(await due(f)).toEqual([`${CALL_DUE}@${String(at + G)}`])
})

it('Sweep: a domain the store cannot read stops the sweep', async () => {
  const { f, at } = await dueCall()
  const memory = f.harness.memory
  const store = {
    durability: memory.durability,
    read: () => Promise.resolve({ kind: 'unavailable' as const, diagnostic: 'down' }),
    readRecord: memory.readRecord.bind(memory),
    commit: memory.commit.bind(memory),
    due: memory.due.bind(memory),
    definition: memory.definition.bind(memory),
    scanPending: memory.scanPending.bind(memory),
    usage: memory.usage.bind(memory),
  }
  const sweep = createToolSweep(store, f.bodies, 4, {
    graceMs: G,
    hostRecords: () => Promise.resolve({ ok: 'removed' as const }),
  })
  expect(await sweep.sweep(f.access.tenant, instantAt(at), 10)).toMatchObject({
    failure: { kind: 'unavailable' },
  })
  expect(await due(f)).toEqual([`${CALL_DUE}@${String(at)}`])
})

it('Ack: the removal instant is now + G when that is later than the expiry of the body', async () => {
  const late = { now: 0 }
  const f = await offloaded()
  ok(await f.preserve())
  const page = await f.resultPage()
  if (page.value.original.kind !== 'offloaded') throw new Error('expected an offloaded result')
  const expiry = msOf(page.value.original.retention.expiresAt)
  late.now = expiry - 1
  vi.spyOn(f.bodies.clock, 'now').mockImplementation(() => instantAt(late.now))
  ok(await acknowledge(f))
  expect(await due(f)).toContain(`${CALL_DUE}@${String(expiry - 1 + G)}`)
})
