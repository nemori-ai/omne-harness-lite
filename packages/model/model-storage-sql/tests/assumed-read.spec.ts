import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ModelCallId } from '@omne-harness/model-contract'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { callViewOf } from '../src/call-view.ts'
import { createSqlModelCommands } from '../src/index.ts'
import { readCall } from '../src/reads.ts'
import { viewedCalls } from '../src/viewed-calls.ts'
import {
  callId,
  coreOptions,
  DIGEST,
  instanceId,
  lookup,
  opId,
  proof,
  sqliteStorage,
  tenantOf,
  textOf,
  type Principal,
} from './fixture.ts'

const A = tenantOf('a')
const CALL = 'model.call'
const DOMAIN: DomainRef = {
  scope: { kind: 'tenant', tenant: textOf(A) },
  transactionDomain: 'shared',
}

function world() {
  const sqlite = sqliteStorage()
  const core = coreOptions([A])
  let reads = 0
  const over = (database: object): SqlStorage => ({
    database,
    registerCombination: input => sqlite.storage.registerCombination(input),
    query: identity => sqlite.storage.query(identity),
    commit: (request, options) => sqlite.storage.commit(request, options),
    read(request, options) {
      if (request.handler === CALL) reads += 1
      return sqlite.storage.read(request, options)
    },
  })
  const storage = over(sqlite.storage.database)
  const commandsOver = (on: SqlStorage) =>
    createSqlModelCommands<Principal>({
      ...core.options,
      storage: on,
      domains: lookup([textOf(A)], 'shared'),
      requestChunkBytes: 65536,
      combination: { combinationVersion: 'v1', manifestDigest: DIGEST },
    }).commands
  const commands = commandsOver(storage)
  const principal = core.admitOf(A, callId('unused'), opId('unused')).principal
  const on = (name: string) => ({ principal, tenant: A, call: callId(name) })
  const claimOf = (name: string, operation: string) => ({
    ...on(name),
    instance: instanceId(),
    operation: opId(operation),
    continuity: proof(callId(name)),
  })
  const controlOf = (name: string, operation: string) =>
    ({ ...on(name), operation: opId(operation), intent: 'cancel' }) as const
  const held = (operation: string | null) => (operation === null ? null : opId(operation))
  return {
    sqlite,
    commands,
    reads: () => reads,
    admit: (name: string, operation = `admit-${name}`) =>
      commands.admit(core.admitOf(A, callId(name), opId(operation))),
    claim: (name: string, operation = `claim-${name}`) => commands.claim(claimOf(name, operation)),
    control: (name: string, operation = `stop-${name}`) =>
      commands.control(controlOf(name, operation)),
    // Commands on a database object of their own write the store without telling this view.
    admitApart: (name: string, operation = `admit-${name}`) =>
      commandsOver(over({})).admit(core.admitOf(A, callId(name), opId(operation))),
    claimApart: (name: string, operation = `claim-${name}`) =>
      commandsOver(over({})).claim(claimOf(name, operation)),
    // What a write's run takes from memory, and what the store holds of the same call.
    kept: (call: ModelCallId, operation: string | null = null) =>
      viewedCalls(storage, callViewOf(storage)).kept(DOMAIN, {
        tenant: textOf(A),
        call,
        operation: held(operation),
      }),
    stored: (call: ModelCallId, operation: string | null = null) =>
      readCall(
        sqlite.storage,
        { kind: 'ready', domain: DOMAIN },
        { tenant: textOf(A), call, operation: held(operation) },
      ),
  }
}

type World = ReturnType<typeof world>

async function readsOf(w: World, work: () => Promise<unknown>): Promise<number> {
  const before = w.reads()
  await work()
  return w.reads() - before
}

describe('a write of a call this process wrote takes the call from memory, not the store', () => {
  it('reads a new call once to admit it, then claims and stops it without reading it again', async () => {
    const w = world()
    expect(await readsOf(w, () => w.admit('x'))).toBe(1)
    expect(await readsOf(w, () => w.claim('x'))).toBe(0)
    expect(await readsOf(w, () => w.control('x'))).toBe(0)
    expect(w.sqlite.rows('shared', 'SELECT count(*) FROM md_operation', [])).toEqual([[3n]])
  })

  it('reads each new call once whether one or four go on together, and no more when K grows', async () => {
    for (const count of [1, 4]) {
      const w = world()
      const names = Array.from({ length: count }, (_, at) => `k${String(at)}`)
      const reads = await readsOf(w, () =>
        Promise.all(
          names.map(async name => {
            expect(await w.admit(name)).toHaveProperty('ok')
            expect(await readsOf(w, () => w.claim(name))).toBe(0)
            expect(await w.control(name)).toHaveProperty('ok')
          }),
        ),
      )
      expect(reads).toBe(count)
    }
  })

  it('recognizes a write again under an operation of its own with no read and no commit', async () => {
    const w = world()
    await w.admit('x')
    const first = await w.claim('x')
    const commits = w.sqlite.commits()
    expect(await readsOf(w, () => w.claim('x'))).toBe(0)
    expect(await w.claim('x')).toEqual(first)
    expect(w.sqlite.commits()).toBe(commits)
  })

  it('answers a write whose operation another process bound from the store, and the participant keeps it', async () => {
    const w = world()
    expect(await w.admit('x')).toHaveProperty('ok')
    expect(w.kept(callId('x'))).toHaveProperty('ok')
    expect(await w.claimApart('x')).toHaveProperty('ok')
    expect(await w.claim('x')).toEqual({
      ok: { tenant: A, call: callId('x'), instance: instanceId(), generation: '1' },
    })
    expect(w.sqlite.rows('shared', 'SELECT count(*) FROM md_operation', [])).toEqual([[2n]])
  })

  it('answers an admission of a call another process admitted as recovered, not as a second write', async () => {
    const w = world()
    expect(await w.admitApart('y')).toHaveProperty('ok')
    expect(await w.admit('y')).toMatchObject({ ok: { call: callId('y'), recovered: true } })
    expect(w.sqlite.rows('shared', 'SELECT count(*) FROM md_call', [])).toEqual([[1n]])
  })
})

type Act =
  | Readonly<{ kind: 'admit' | 'claim' | 'stop'; call: number }>
  | Readonly<{ kind: 'fault'; fault: 'lost' | 'refused' }>

/** Runs the plan, comparing after each act every call memory answers with the store: the versions it saw, by call. */
async function comparedOver(plan: readonly Act[]): Promise<ReadonlySet<string>> {
  const seen = new Set<string>()
  const w = world()
  for (const [at, step] of plan.entries()) {
    const name = step.kind === 'fault' ? '' : `c${String(step.call)}`
    if (step.kind === 'fault') {
      if (step.fault === 'lost') w.sqlite.hooks.loseNextReply = true
      else w.sqlite.hooks.rejectNext = 'queue_full'
    } else if (step.kind === 'admit') await w.admit(name, `admit-${String(at)}`)
    else if (step.kind === 'claim') await w.claim(name, `claim-${String(at)}`)
    else await w.control(name, `stop-${String(at)}`)
    for (let call = 0; call <= 2; call += 1) {
      const id = callId(`c${String(call)}`)
      const kept = w.kept(id)
      if (kept === undefined || !('ok' in kept) || kept.ok.record === undefined) continue
      const stored = await w.stored(id)
      if (!('ok' in stored) || stored.ok.record === undefined)
        throw new Error('the store holds no record of a call memory answered')
      expect(kept.ok.record).toEqual(stored.ok.record)
      seen.add(JSON.stringify([call, kept.ok.record.version]))
    }
  }
  return seen
}

describe('what memory answers of a call is what the store holds of it', () => {
  it('equals the stored records field by field over a run that takes three calls through every kind of write and both faults', async () => {
    const write = (kind: 'admit' | 'claim' | 'stop', call: number): Act => ({ kind, call })
    const fault = (what: 'lost' | 'refused'): Act => ({ kind: 'fault', fault: what })
    const plan: readonly Act[] = [
      ...[write('admit', 0), write('claim', 0), write('stop', 0), write('claim', 0)],
      ...[
        write('admit', 1),
        fault('refused'),
        write('claim', 1),
        write('claim', 1),
        write('stop', 1),
      ],
      ...[write('admit', 2), write('claim', 2), write('stop', 2), fault('lost'), write('stop', 2)],
      ...[write('claim', 2), write('stop', 0), write('claim', 1)],
    ]
    const seen = await comparedOver(plan)
    expect(seen.size).toBeGreaterThan(8)
  })

  it('equals the stored records field by field after any run of writes, lost replies and refusals', async () => {
    const act = fc.oneof(
      { weight: 3, arbitrary: fc.record({ kind: fc.constant('admit' as const), call: fc.nat(2) }) },
      { weight: 3, arbitrary: fc.record({ kind: fc.constant('claim' as const), call: fc.nat(2) }) },
      { weight: 2, arbitrary: fc.record({ kind: fc.constant('stop' as const), call: fc.nat(2) }) },
      {
        weight: 1,
        arbitrary: fc.record({
          kind: fc.constant('fault' as const),
          fault: fc.constantFrom('lost' as const, 'refused' as const),
        }),
      },
    )
    await fc.assert(
      fc.asyncProperty(fc.array(act, { minLength: 1, maxLength: 20 }), async plan => {
        await comparedOver(plan)
      }),
      { numRuns: 80 },
    )
  })

  it('answers the binding of an operation it committed as the store does, and none for another', async () => {
    const w = world()
    await w.admit('x')
    await w.claim('x', 'c1')
    const kept = w.kept(callId('x'), 'c1')
    const stored = await w.stored(callId('x'), 'c1')
    if (kept === undefined || !('ok' in kept) || !('ok' in stored)) throw new Error('a read failed')
    expect(kept.ok.binding).toEqual(stored.ok.binding)
    expect(kept.ok.binding).not.toBeNull()
    const other = w.kept(callId('x'), 'never')
    if (other === undefined || !('ok' in other)) throw new Error('a read failed')
    expect(other.ok.binding).toBeNull()
  })
})

describe('a write the storage never took', () => {
  it('is written again under the same operation rather than answered from memory', async () => {
    const w = world()
    await w.admit('x')
    w.sqlite.hooks.rejectNext = 'queue_full'
    expect(await w.claim('x', 'c1')).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'model-records' },
    })
    const commits = w.sqlite.commits()
    expect(await w.claim('x', 'c1')).toHaveProperty('ok')
    expect(w.sqlite.commits()).toBe(commits + 1)
    expect(w.sqlite.rows('shared', 'SELECT count(*) FROM md_operation', [])).toEqual([[2n]])
  })
})

describe('a write whose outcome is unknown', () => {
  it('leaves its call to be read from the store by every later write, even after a write that was told', async () => {
    const w = world()
    await w.admit('x')
    w.sqlite.hooks.loseNextReply = true
    expect(await w.claim('x')).toEqual({
      failure: { kind: 'commit-unknown', operation: opId('claim-x') },
    })
    expect(await readsOf(w, () => w.claim('x'))).toBeGreaterThanOrEqual(1)
    expect(await readsOf(w, () => w.control('x'))).toBeGreaterThanOrEqual(1)
    expect(w.kept(callId('x'))).toBeUndefined()
    expect(await readsOf(w, () => w.control('x', 'stop-again'))).toBeGreaterThanOrEqual(1)
  })

  it('does not answer an operation from memory when the write that bound it came back unknown', async () => {
    const w = world()
    await w.admit('x')
    w.sqlite.hooks.loseNextReply = true
    await w.claim('x', 'c1')
    const kept = w.kept(callId('x'), 'c1')
    if (kept === undefined) return
    if (!('ok' in kept)) throw new Error('a read failed')
    expect(kept.ok.binding).toBeNull()
  })
})
