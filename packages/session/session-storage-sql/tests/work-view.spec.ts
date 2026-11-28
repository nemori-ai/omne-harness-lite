import fc from 'fast-check'
import type { WorkSnapshot } from '@omne-harness/session-contract'
import {
  evidence,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import type { TenantId } from '@omne-harness/legal-identity'
import type { CommitResultV2, SqlStorage } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { heardOf } from '../src/committed.ts'
import { createSessionStorage } from '../src/index.ts'
import { workCacheOf } from '../src/work-cache.ts'
import { app, TENANT_A, TENANT_B, type App } from './fixtures/app.ts'

type Port = App['port']
type Fault = 'none' | 'reply-lost' | 'dropped-unknown' | 'rejected'

const WHOLE = 'session.work'
const VERSION = 'session.work-version'
const SESSIONS = ['session-1', 'session-2'] as const

function okOf(answer: Awaited<ReturnType<Port['readWork']>>): WorkSnapshot {
  if ('failure' in answer) throw new Error(`readWork failed: ${JSON.stringify(answer.failure)}`)
  return answer.ok
}

const readsOf = (a: App, handler: string, from: number): number =>
  a.provider.calls.slice(from).filter(call => call.kind === 'read' && call.handler === handler)
    .length

type Probe = Readonly<{
  port: Port
  arm(fault: Fault): void
  hold(when: 'before-the-store' | 'after-the-store'): Readonly<{
    reached: Promise<void>
    release(): void
  }>
  holdAnswer(handler: string): Readonly<{ reached: Promise<void>; release(): void }>
}>

// A port over the same database object, so over the same view, whose storage can lose a reply, drop a commit, refuse one or hold one.
function probed(a: App): Probe {
  let armed: Fault = 'none'
  let gate: Readonly<{ when: string; reached: () => void; released: Promise<void> }> | undefined
  let answerGate:
    | Readonly<{ handler: string; reached: () => void; released: Promise<void> }>
    | undefined
  const inner = a.provider.storage
  const storage: SqlStorage = {
    database: inner.database,
    registerCombination: input => inner.registerCombination(input),
    query: identity => inner.query(identity),
    async read(request, options) {
      const answer = await inner.read(request, options)
      const held = answerGate
      if (held?.handler !== request.handler) return answer
      answerGate = undefined
      held.reached()
      await held.released
      return answer
    },
    async commit(request, options) {
      const held = gate
      gate = undefined
      if (held?.when === 'before-the-store') {
        held.reached()
        await held.released
      }
      const fault = armed
      armed = 'none'
      const unknown = { kind: 'unknown', identity: request.identity, diagnostic: 'test' } as const
      if (fault === 'dropped-unknown') return unknown
      if (fault === 'rejected')
        return {
          kind: 'rejected_before_accept',
          identity: request.identity,
          reason: 'domain_unavailable',
          diagnostic: 'test fault',
        }
      const result = await inner.commit(request, options)
      if (held?.when === 'after-the-store') {
        held.reached()
        await held.released
      }
      return fault === 'reply-lost' ? unknown : result
    },
  }
  return {
    port: createSessionStorage<string>({ ...a.storageOptions, storage }),
    arm(fault) {
      armed = fault
    },
    hold(when) {
      const reached = Promise.withResolvers<void>()
      const released = Promise.withResolvers<void>()
      gate = { when, reached: reached.resolve, released: released.promise }
      return { reached: reached.promise, release: released.resolve }
    },
    holdAnswer(handler) {
      const reached = Promise.withResolvers<void>()
      const released = Promise.withResolvers<void>()
      answerGate = { handler, reached: reached.resolve, released: released.promise }
      return { reached: reached.promise, release: released.resolve }
    },
  }
}

// A port on a database object of its own holds no view of this store: it answers what the store holds.
const fromTheStore = (a: App, tenant: TenantId, session: string) => {
  const inner = a.provider.storage
  return createSessionStorage<string>({
    ...a.storageOptions,
    storage: {
      database: {},
      registerCombination: input => inner.registerCombination(input),
      query: identity => inner.query(identity),
      read: (request, options) => inner.read(request, options),
      commit: (request, options) => inner.commit(request, options),
    },
  }).readWork(a.access(tenant, session))
}

const accept = (a: App, port: Port, tenant: TenantId, session: string, name: string) =>
  port.commit({
    access: a.access(tenant, session),
    command: {
      kind: 'accept',
      input: {
        tenant,
        session: sessionId(session),
        operation: operationId(`accept-${name}`),
        value: ordinaryInput(name),
      },
    },
    guards: [],
  })

async function scene() {
  const a = await app()
  for (const session of SESSIONS) expect(await a.create(TENANT_A, session)).toHaveProperty('ok')
  expect(await a.create(TENANT_B)).toHaveProperty('ok')
  return { a, probe: probed(a) }
}

type Act =
  | Readonly<{ kind: 'read'; session: number }>
  | Readonly<{ kind: 'accept'; session: number }>
  | Readonly<{ kind: 'accept-elsewhere' | 'child' }>
  | Readonly<{ kind: 'fault'; fault: Exclude<Fault, 'none'> }>

const session = fc.integer({ min: 0, max: 1 })
const acts = fc.array(
  fc.oneof(
    { weight: 6, arbitrary: session.map((at): Act => ({ kind: 'read', session: at })) },
    { weight: 5, arbitrary: session.map((at): Act => ({ kind: 'accept', session: at })) },
    { weight: 1, arbitrary: fc.constant<Act>({ kind: 'accept-elsewhere' }) },
    { weight: 2, arbitrary: fc.constant<Act>({ kind: 'child' }) },
    {
      weight: 1,
      arbitrary: fc
        .constantFrom('reply-lost', 'dropped-unknown', 'rejected' as const)
        .map((fault): Act => ({ kind: 'fault', fault })),
    },
  ),
  { minLength: 1, maxLength: 20 },
)

describe('the work of a session, answered from the view of its writer', () => {
  it(
    'is what a port that reads the store every time answers, after any run of commits, faults and commits of other sessions',
    { timeout: 300_000 },
    async () => {
      await fc.assert(
        fc.asyncProperty(acts, async plan => {
          const { a, probe } = await scene()
          const same = async (name: string): Promise<void> => {
            const expected = okOf(await fromTheStore(a, TENANT_A, name))
            expect(okOf(await probe.port.readWork(a.access(TENANT_A, name)))).toEqual(expected)
          }
          const all = async (): Promise<void> => {
            for (const name of SESSIONS) await same(name)
          }
          await all()
          let serial = 0
          for (const act of plan) {
            serial += 1
            const name = 'session' in act ? (SESSIONS[act.session] ?? SESSIONS[0]) : SESSIONS[0]
            if (act.kind === 'read') await same(name)
            else if (act.kind === 'fault') probe.arm(act.fault)
            else if (act.kind === 'accept-elsewhere')
              await accept(a, probe.port, TENANT_B, 'session-1', `b-${String(serial)}`)
            else if (act.kind === 'child') {
              // A child writes its record into the log of its parent in the same commit: a commit of one session that moves another.
              await a.create(TENANT_A, `child-${String(serial)}`, {
                relation: {
                  kind: 'child',
                  parent: sessionId('session-1'),
                  basis: evidence('dispatch'),
                },
                attendance: 'unattended',
              })
              await all()
            } else {
              await accept(a, probe.port, TENANT_A, name, `a-${String(serial)}`)
              await all()
            }
          }
          await all()
        }),
        { numRuns: 30 },
      )
    },
  )

  it(
    'asks the store nothing between commits, and a commit reads as much however long the session is',
    { timeout: 300_000 },
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 1, max: 6 }),
          fc.integer({ min: 1, max: 24 }),
          async (length, asks) => {
            const { a, probe } = await scene()
            const access = a.access(TENANT_A)
            let serial = 0
            const grow = async (count: number): Promise<void> => {
              for (let index = 0; index < count; index += 1) {
                serial += 1
                expect(
                  await accept(a, probe.port, TENANT_A, 'session-1', `g-${String(serial)}`),
                ).toHaveProperty('ok')
              }
            }
            const measured = async (count: number): Promise<Readonly<Record<string, number>>> => {
              const from = a.provider.calls.length
              await grow(1)
              for (let index = 0; index < count; index += 1) okOf(await probe.port.readWork(access))
              const reads: Record<string, number> = {}
              for (const call of a.provider.calls.slice(from))
                if (call.kind === 'read') reads[call.handler] = (reads[call.handler] ?? 0) + 1
              return reads
            }
            okOf(await probe.port.readWork(access))
            await grow(length)
            const short = await measured(asks)
            await grow(length)
            const long = await measured(asks * 2)
            expect(short[VERSION] ?? 0).toBe(0)
            expect(short[WHOLE] ?? 0).toBe(0)
            expect(long).toEqual(short)
          },
        ),
        { numRuns: 10 },
      )
    },
  )

  it.each(['before-the-store', 'after-the-store'] as const)(
    'a read that comes while a commit of its session is on its way (held %s) waits for it and asks the store nothing',
    async when => {
      const { a, probe } = await scene()
      const access = a.access(TENANT_A)
      const before = okOf(await probe.port.readWork(access))
      const held = probe.hold(when)
      const accepting = accept(a, probe.port, TENANT_A, 'session-1', 'held')
      await held.reached
      const from = a.provider.calls.length
      let answered = false
      const reading = probe.port.readWork(access).then(answer => {
        answered = true
        return okOf(answer)
      })
      await new Promise(done => setTimeout(done, 20))
      expect(answered).toBe(false)
      held.release()
      expect(await accepting).toHaveProperty('ok')
      const after = await reading
      expect(BigInt(after.revision)).toBe(BigInt(before.revision) + 1n)
      expect([readsOf(a, VERSION, from), readsOf(a, WHOLE, from)]).toEqual([0, 0])
    },
  )

  it('a read waits for a commit of its session no longer than the bound: after it, the read asks the version and answers what the store holds', async () => {
    const a = await app({ workCache: { landingWaitMs: 30 } })
    expect(await a.create(TENANT_A)).toHaveProperty('ok')
    const probe = probed(a)
    const access = a.access(TENANT_A)
    const before = okOf(await probe.port.readWork(access))
    const held = probe.hold('before-the-store')
    const accepting = accept(a, probe.port, TENANT_A, 'session-1', 'held')
    await held.reached
    const from = a.provider.calls.length
    const began = performance.now()
    expect(okOf(await probe.port.readWork(access))).toEqual(before)
    expect(performance.now() - began).toBeGreaterThanOrEqual(25)
    expect([readsOf(a, VERSION, from), readsOf(a, WHOLE, from)]).toEqual([1, 0])
    held.release()
    expect(await accepting).toHaveProperty('ok')
    const after = okOf(await probe.port.readWork(access))
    expect(BigInt(after.revision)).toBe(BigInt(before.revision) + 1n)
  })

  it('a bound of zero never waits: a read that comes while a commit of its session is on its way asks the version at once', async () => {
    const a = await app({ workCache: { landingWaitMs: 0 } })
    expect(await a.create(TENANT_A)).toHaveProperty('ok')
    const probe = probed(a)
    const access = a.access(TENANT_A)
    const before = okOf(await probe.port.readWork(access))
    const held = probe.hold('before-the-store')
    const accepting = accept(a, probe.port, TENANT_A, 'session-1', 'held')
    await held.reached
    const from = a.provider.calls.length
    expect(okOf(await probe.port.readWork(access))).toEqual(before)
    expect(readsOf(a, VERSION, from)).toBe(1)
    held.release()
    expect(await accepting).toHaveProperty('ok')
  })

  it('a read that comes while a commit of another session of the tenant is on its way asks the version and does not wait', async () => {
    const { a, probe } = await scene()
    const access = a.access(TENANT_A)
    const before = okOf(await probe.port.readWork(access))
    const held = probe.hold('after-the-store')
    const accepting = accept(a, probe.port, TENANT_A, 'session-2', 'held')
    await held.reached
    const from = a.provider.calls.length
    expect(okOf(await probe.port.readWork(access))).toEqual(before)
    expect([readsOf(a, VERSION, from), readsOf(a, WHOLE, from)]).toEqual([1, 0])
    held.release()
    expect(await accepting).toHaveProperty('ok')
  })

  it('after a commit of another session of the tenant, the first read asks the version once and the next ones nothing', async () => {
    const { a, probe } = await scene()
    const access = a.access(TENANT_A)
    const before = okOf(await probe.port.readWork(access))
    expect(await accept(a, probe.port, TENANT_A, 'session-2', 'other')).toHaveProperty('ok')
    const from = a.provider.calls.length
    for (let index = 0; index < 4; index += 1)
      expect(okOf(await probe.port.readWork(access))).toEqual(before)
    expect([readsOf(a, VERSION, from), readsOf(a, WHOLE, from)]).toEqual([1, 0])
  })

  it('an answer of the store that was asked before a commit was told and came after it is not taken for the present', async () => {
    const { a, probe } = await scene()
    const access = a.access(TENANT_A)
    const before = okOf(await probe.port.readWork(access))
    expect(await accept(a, probe.port, TENANT_A, 'session-2', 'other')).toHaveProperty('ok')
    const held = probe.holdAnswer(VERSION)
    const reading = probe.port.readWork(access)
    await held.reached
    expect(
      await a.create(TENANT_A, 'child-1', {
        relation: { kind: 'child', parent: sessionId('session-1'), basis: evidence('dispatch') },
        attendance: 'unattended',
      }),
    ).toHaveProperty('ok')
    held.release()
    expect(okOf(await reading)).toEqual(before)
    const after = okOf(await probe.port.readWork(access))
    expect(after).toEqual(okOf(await fromTheStore(a, TENANT_A, 'session-1')))
    expect(BigInt(after.revision)).toBe(BigInt(before.revision) + 1n)
  })

  it('a commit of another tenant leaves the view of this one as it is', async () => {
    const { a, probe } = await scene()
    const access = a.access(TENANT_A)
    okOf(await probe.port.readWork(access))
    expect(await accept(a, probe.port, TENANT_B, 'session-1', 'other')).toHaveProperty('ok')
    const from = a.provider.calls.length
    okOf(await probe.port.readWork(access))
    expect(readsOf(a, VERSION, from)).toBe(0)
  })

  it('a commit the store refused before it ran leaves the view as it is', async () => {
    const { a, probe } = await scene()
    const access = a.access(TENANT_A)
    const before = okOf(await probe.port.readWork(access))
    probe.arm('rejected')
    await accept(a, probe.port, TENANT_A, 'session-1', 'refused')
    const from = a.provider.calls.length
    expect(okOf(await probe.port.readWork(access))).toEqual(before)
    expect(readsOf(a, VERSION, from)).toBe(0)
  })

  it.each(['reply-lost', 'dropped-unknown'] as const)(
    'once the outcome of a commit stayed unknown (%s), every read of the tenant asks the version, and another tenant is not touched',
    async fault => {
      const { a, probe } = await scene()
      okOf(await probe.port.readWork(a.access(TENANT_A)))
      okOf(await probe.port.readWork(a.access(TENANT_B)))
      probe.arm(fault)
      await accept(a, probe.port, TENANT_A, 'session-1', 'lost')
      const from = a.provider.calls.length
      const answers: WorkSnapshot[] = []
      for (let index = 0; index < 3; index += 1) {
        for (const name of SESSIONS)
          answers.push(okOf(await probe.port.readWork(a.access(TENANT_A, name))))
        okOf(await probe.port.readWork(a.access(TENANT_B)))
      }
      const versionReads = (domain: string): number =>
        a.provider.calls
          .slice(from)
          .filter(
            call =>
              call.kind === 'read' &&
              call.handler === VERSION &&
              call.domain.transactionDomain === domain,
          ).length
      expect([versionReads('dom_0'), versionReads('dom_1')]).toEqual([6, 0])
      for (const [at, name] of [...SESSIONS, ...SESSIONS, ...SESSIONS].entries())
        expect(answers[at]).toEqual(okOf(await fromTheStore(a, TENANT_A, name)))
    },
  )
})

describe('what the view of the work hears of a commit', () => {
  const result = (value: object): CommitResultV2 => value as CommitResultV2

  it.each([
    ['rolled back', { kind: 'rolled_back' }, 'not-applied'],
    ['refused for its identity', { kind: 'identity_conflict' }, 'not-applied'],
    ['refused before it ran', { kind: 'rejected_before_accept', reason: 'closing' }, 'not-applied'],
    [
      'refused because another writer is the current one',
      { kind: 'rejected_before_accept', reason: 'writer_not_current' },
      'unknown',
    ],
    ['of unknown outcome', { kind: 'unknown' }, 'unknown'],
  ] as const)('a commit %s is heard as %s, and as nothing else', (_name, told, expected) => {
    expect(heardOf(result(told))).toEqual({ kind: expected })
  })

  it('a commit that applied is heard with its receipt and whether it was recalled', () => {
    const receipt = result({ kind: 'committed', recalled: true, responses: [] })
    expect(heardOf(receipt)).toEqual({ kind: 'applied', receipt, recalled: true })
  })

  it('a commit that throws leaves every read of the tenant asking the version, and the error reaches the caller', async () => {
    const a = await app()
    expect(await a.create(TENANT_A)).toHaveProperty('ok')
    const inner = a.provider.storage
    const port = createSessionStorage<string>({
      ...a.storageOptions,
      storage: {
        database: inner.database,
        registerCombination: input => inner.registerCombination(input),
        query: identity => inner.query(identity),
        read: (request, options) => inner.read(request, options),
        commit: () => Promise.reject(new Error('the connection broke')),
      },
    })
    const access = a.access(TENANT_A)
    okOf(await port.readWork(access))
    const settled = a.provider.calls.length
    okOf(await port.readWork(access))
    expect(readsOf(a, VERSION, settled)).toBe(0)
    await expect(accept(a, port, TENANT_A, 'session-1', 'broken')).rejects.toThrow(
      'the connection broke',
    )
    const from = a.provider.calls.length
    okOf(await port.readWork(access))
    okOf(await port.readWork(access))
    expect(readsOf(a, VERSION, from)).toBe(2)
  })

  it('a read that waits for a commit of its session is woken when the commit lands, long before the bound', async () => {
    const a = await app({ workCache: { landingWaitMs: 60_000 } })
    expect(await a.create(TENANT_A)).toHaveProperty('ok')
    const probe = probed(a)
    const access = a.access(TENANT_A)
    const before = okOf(await probe.port.readWork(access))
    const held = probe.hold('after-the-store')
    const accepting = accept(a, probe.port, TENANT_A, 'session-1', 'held')
    await held.reached
    const from = a.provider.calls.length
    const reading = probe.port.readWork(access)
    held.release()
    expect(await accepting).toHaveProperty('ok')
    const after = okOf(await reading)
    expect(BigInt(after.revision)).toBe(BigInt(before.revision) + 1n)
    expect([readsOf(a, VERSION, from), readsOf(a, WHOLE, from)]).toEqual([0, 0])
    const waitedFor = [...workCacheOf(a.provider.storage).writers.values()].map(
      writer => writer.landings.size,
    )
    expect(waitedFor).toEqual([0])
  })
})
