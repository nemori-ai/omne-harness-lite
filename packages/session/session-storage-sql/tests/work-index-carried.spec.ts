import type { WorkSnapshot } from '@omne-harness/session-contract'
import {
  evidence,
  guard,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import type { CommitResultV2, SqlStorage } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { canonicalText, encodeValue } from '../src/codec.ts'
import { createSessionStorage } from '../src/index.ts'
import { app, TENANT_A, type App } from './fixtures/app.ts'
import { activeRun, agentPublisher, startRun } from './fixtures/real-provider.ts'

const SESSION = 'session-1'
const OWN_READS = new Set(['session.work', 'session.work-version', 'session.work-index'])

const ok = <T>(value: unknown): T => {
  expect(value, JSON.stringify(value)).toHaveProperty('ok')
  return (value as { ok: T }).ok
}

type Rewrite = (result: CommitResultV2) => CommitResultV2

type Writer = Readonly<{ over: App; agent: ReturnType<typeof agentPublisher> }>

// A second instance over the same database: its commits pass through `rewrite`, its cache is its own.
function instance(a: App) {
  const rewrites: Rewrite[] = []
  const storage: SqlStorage = {
    database: {},
    registerCombination: input => a.provider.storage.registerCombination(input),
    commit: async request => {
      const result = await a.provider.storage.commit(request)
      const rewrite = rewrites.shift()
      return rewrite === undefined ? result : rewrite(result)
    },
    query: identity => a.provider.storage.query(identity),
    read: (request, options) => a.provider.storage.read(request, options),
  }
  const port = createSessionStorage<string>({ ...a.storageOptions, storage })
  const agent = agentPublisher({
    storage,
    combination: { combinationVersion: 'c1', manifestDigest: 'a'.repeat(64) },
    domainOf: () => 'dom_0',
    journal: true,
  })
  return { port, agent, rewrites, over: { ...a, port } }
}

// The instance of the app itself, with an Agent writer whose commits pass its exit.
const own = (a: App): Writer => ({
  over: a,
  agent: agentPublisher({
    storage: a.provider.storage,
    combination: { combinationVersion: 'c1', manifestDigest: 'a'.repeat(64) },
    domainOf: () => 'dom_0',
    journal: true,
  }),
})

const readWork = async (port: App['port'], a: App): Promise<WorkSnapshot> =>
  ok<WorkSnapshot>(await port.readWork(a.access(TENANT_A)))

// What this database holds, read whole by an instance that keeps nothing of it.
const stored = (a: App): Promise<WorkSnapshot> => readWork(instance(a).port, a)

const same = (left: WorkSnapshot, right: WorkSnapshot): void =>
  expect(canonicalText(encodeValue(left))).toBe(canonicalText(encodeValue(right)))

// Reads of the work view from the last commit on: the fold of that commit and the reads after it.
function ownReadsSince(a: App, from: number): string[] {
  const calls = a.provider.calls.slice(from)
  const committed = calls.findLastIndex(call => call.kind === 'commit')
  return calls
    .slice(committed + 1)
    .flatMap(call => (call.kind === 'read' && OWN_READS.has(call.handler) ? [call.handler] : []))
}

const admit = (on: Writer, run: ReturnType<typeof activeRun>, input: string) =>
  on.agent.admit({
    tenant: TENANT_A,
    session: SESSION,
    execution: run.execution,
    input,
    operation: `aop-${input}`,
    accepted: evidence(`agent/accepted/${input}`),
    grant: evidence(`agent/receipt/${input}`),
    attachment: `attachment-${input}`,
    attempt: run.attempt,
  })

type Step = 'accept' | 'start' | 'admit'

// One step of a sequence, chosen from those the state allows.
async function stepOf(a: App, on: Writer, pick: number, n: number): Promise<Step> {
  const work = await stored(a)
  const admitted = new Set(
    (work.historyIndex?.inputs ?? []).filter(item => item.members.length > 0).map(i => i.input),
  )
  const open = work.pending.filter(input => !admitted.has(input))
  const steps: Step[] = ['accept']
  if (work.run.kind !== 'active' && work.pending.length > 0) steps.push('start')
  if (work.run.kind === 'active' && work.run.advance !== null && open.length > 0)
    steps.push('admit')
  const step = steps[pick % steps.length] as Step
  if (step === 'accept') ok(await a.accept(TENANT_A, SESSION, `input-${String(n)}`))
  if (step === 'start') ok(await startRun(on.over, `start-run-${String(n)}`))
  if (step === 'admit') await admit(on, activeRun(work), open[0] as string)
  return step
}

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state >>> 16
  }
}

describe('the index a commit carries back is the one the store answers', () => {
  it('after every commit and publication of a sequence: no read of the work view, and the held snapshot equals a whole read', async () => {
    const sequences = new Set<string>()
    for (let seed = 1; seed <= 12; seed += 1) {
      const next = random(seed)
      const a = await app()
      const on = own(a)
      ok(await a.create(TENANT_A))
      await readWork(a.port, a)
      const steps: Step[] = []
      for (let n = 1; n <= 8; n += 1) {
        const from = a.provider.calls.length
        steps.push(await stepOf(a, on, next(), n))
        const held = await readWork(a.port, a)
        expect(ownReadsSince(a, from), `seed ${String(seed)}: ${steps.join(' ')}`).toEqual([])
        same(held, await stored(a))
      }
      sequences.add(steps.join(' '))
    }
    console.log(`distinct sequences: ${String(sequences.size)}`)
    expect(sequences.size).toBeGreaterThan(6)
    for (const step of ['accept', 'start', 'admit'])
      expect(
        [...sequences].some(text => text.includes(step)),
        step,
      ).toBe(true)
  })

  it('an index carried for another snapshot is not taken: the index is read, and the answer equals a whole read', async () => {
    const a = await app()
    const on = instance(a)
    ok(await a.create(TENANT_A))
    await readWork(on.port, a)
    on.rewrites.push(result => withCarriedAfter(result, after => ({ ...after, input: 'other' })))
    const from = a.provider.calls.length
    ok(await on.port.commit(acceptCommand(a, 'input-1')))
    expect(ownReadsSince(a, from)).toEqual(['session.work-index'])
    same(await readWork(on.port, a), await stored(a))
  })
})

const acceptCommand = (a: App, input: string) => ({
  access: a.access(TENANT_A),
  command: {
    kind: 'accept' as const,
    input: {
      tenant: TENANT_A,
      session: sessionId(SESSION),
      operation: operationId(`accept-${input}`),
      value: ordinaryInput(input),
    },
  },
  guards: [guard('login', 'login-entry', 'present')],
})

function withCarriedAfter(
  result: CommitResultV2,
  change: (after: Record<string, unknown>) => Record<string, unknown>,
): CommitResultV2 {
  if (result.kind !== 'committed') return result
  const responses = result.responses.map(item => {
    const { reply } = item
    if (reply.kind !== 'participated' || reply.carried === undefined) return item
    const carried = JSON.parse(reply.carried) as Record<string, unknown>
    if (carried['after'] === undefined) return item
    const after = change(carried['after'] as Record<string, unknown>)
    return { ...item, reply: { ...reply, carried: JSON.stringify({ ...carried, after }) } }
  })
  return { ...result, responses: responses as unknown as typeof result.responses }
}

describe('a commit whose outcome is not known', () => {
  it('a publication answered unknown: the next read asks the store, never the held index', async () => {
    const a = await app()
    const on = instance(a)
    ok(await a.create(TENANT_A))
    ok(await a.accept(TENANT_A, SESSION, 'input-1'))
    ok(await startRun(on.over, 'start-run-1'))
    ok(await a.accept(TENANT_A, SESSION, 'input-2'))
    const run = activeRun(await readWork(on.port, a))
    on.rewrites.push(() => ({ kind: 'unknown' }) as CommitResultV2)
    await expect(admit(on, run, 'input-2')).rejects.toThrow(/did not commit/u)
    const from = a.provider.calls.length
    const after = await readWork(on.port, a)
    expect(ownReadsSince(a, from).length).toBeGreaterThan(0)
    same(after, await stored(a))
    const members = after.historyIndex?.inputs.find(item => item.input === 'input-2')?.members
    expect(members?.map(item => item.attempt)).toEqual([run.attempt])
  })

  it('a session commit answered unknown: the next read asks the store and answers the commit', async () => {
    const a = await app()
    const on = instance(a)
    ok(await a.create(TENANT_A))
    const before = await readWork(on.port, a)
    on.rewrites.push(() => ({ kind: 'unknown' }) as CommitResultV2)
    await on.port.commit(acceptCommand(a, 'input-1'))
    const from = a.provider.calls.length
    const after = await readWork(on.port, a)
    expect(ownReadsSince(a, from).length).toBeGreaterThan(0)
    expect(after.revision).not.toBe(before.revision)
    same(after, await stored(a))
  })
})
