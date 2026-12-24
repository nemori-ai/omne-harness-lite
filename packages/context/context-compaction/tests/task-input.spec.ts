import { describe, expect, it } from 'vitest'
import type { CompactionTaskRef, Failure } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { createContextCompaction, type CompactionRecord } from '../src/provider.ts'
import type { CompactionProviderOptions, CompactionStore } from '../src/provider.ts'
import { access, adoption, ok, operation, ref, request } from './request-fixture.ts'
import { inputOf, readFrozen } from './frozen-inputs.ts'

function memory(): CompactionStore {
  const records = new Map<string, CompactionRecord>()
  const key = (item: CompactionTaskRef) => JSON.stringify([item.authority, item.tenant, item.task])
  return {
    read: async item => succeed(records.get(key(item)) ?? null),
    async change(item, decide) {
      const change = decide(records.get(key(item)) ?? null)
      if ('failure' in change) return change
      if (change.ok.record !== null) records.set(key(item), change.ok.record)
      return succeed(change.ok.value)
    },
    pending: async () => succeed({ refs: [], next: null }),
  }
}

type Given = Partial<CompactionProviderOptions<string>>
function provider(given: Given = {}) {
  const seen: unknown[] = []
  const made = createContextCompaction<string>({
    authority: ref.authority,
    adoption,
    store: memory(),
    input: readFrozen,
    authorize: async () => succeed(undefined),
    custody: async () => succeed(undefined),
    executor: {
      async advance(_request, input) {
        seen.push(input)
        return succeed({
          phase: 'terminal',
          outcome: { kind: 'failed', reason: 'execution-limit', diagnostic: 'done' },
          physical: 'settled',
        })
      },
      cancel: async () => succeed('settled'),
    },
    ...given,
  })
  return { ...made, seen }
}
const settledSoon = async (told: Promise<void>) =>
  Promise.race([
    told.then(() => true),
    new Promise<false>(resolve => setTimeout(resolve, 20, false)),
  ])

describe('the input a task names', () => {
  it('reaches the executor as its holder keeps it, read once', async () => {
    let reads = 0
    const f = provider({ input: given => ((reads += 1), readFrozen(given)) })
    const given = request()
    ok(await f.service.admit({ ...access, request: given }))
    expect(reads).toBe(0)
    ok(await f.reconcile(given.ref))
    expect(f.seen).toEqual([inputOf(given)])
    expect(reads).toBe(1)
  })

  it.each([
    [{ kind: 'reclaimed' }, 'source-lost'],
    [{ kind: 'invalid', field: 'input', reason: 'digest' }, 'source-lost'],
    [{ kind: 'denied', action: 'read-compaction-input' }, 'execution-failed'],
  ] as const)(
    'ends the task where the answer to the read will not change: %j',
    async (failure, reason) => {
      const f = provider({ input: async () => fail<Failure>(failure) })
      const given = request()
      ok(await f.service.admit({ ...access, request: given }))
      expect(ok(await f.reconcile(given.ref))).toMatchObject({
        phase: 'terminal',
        outcome: { kind: 'failed', reason },
      })
      expect(f.seen).toEqual([])
    },
  )

  it.each([
    { kind: 'unavailable', owner: 'session', diagnostic: 'away' },
    { kind: 'changed' },
  ] as const)('keeps the task open where the read may answer later: %j', async failure => {
    let away = true
    const f = provider({
      input: async given => (away ? fail<Failure>(failure) : readFrozen(given)),
    })
    const given = request()
    ok(await f.service.admit({ ...access, request: given }))
    expect(await f.reconcile(given.ref)).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(ok(await f.service.inspect({ ...access, ref: given.ref }))).toMatchObject({
      state: { phase: 'pending' },
    })
    away = false
    expect(ok(await f.reconcile(given.ref))).toMatchObject({ phase: 'terminal' })
  })
})

describe('telling that a task may have ended', () => {
  it('waits while the task is pending and tells every waiter when it ends', async () => {
    const f = provider()
    const given = request()
    ok(await f.service.admit({ ...access, request: given }))
    const waits = [
      f.service.settled({ ...access, ref: given.ref }),
      f.service.settled({ ...access, ref: given.ref }),
    ]
    expect(await settledSoon(waits[0]!)).toBe(false)
    ok(await f.reconcile(given.ref))
    expect(await Promise.all(waits.map(settledSoon))).toEqual([true, true])
  })

  it('tells at once of a task that ended before, or that it does not hold', async () => {
    const f = provider()
    const given = request()
    expect(await settledSoon(f.service.settled({ ...access, ref: given.ref }))).toBe(true)
    ok(await f.service.admit({ ...access, request: given }))
    ok(await f.reconcile(given.ref))
    expect(await settledSoon(f.service.settled({ ...access, ref: given.ref }))).toBe(true)
  })

  it('does not miss an end that falls while the state is read', async () => {
    const store = memory()
    let hold: (() => void) | null = null
    const f = provider({
      store: {
        ...store,
        async read(item) {
          const found = await store.read(item)
          if (hold === null) return found
          await new Promise<void>(resolve => (hold = resolve))
          return found
        },
      },
    })
    const given = request()
    ok(await f.service.admit({ ...access, request: given }))
    hold = () => undefined
    const told = f.service.settled({ ...access, ref: given.ref })
    await new Promise(resolve => setTimeout(resolve, 5))
    const release = hold as () => void
    hold = null
    ok(await f.reconcile(given.ref))
    release()
    expect(await settledSoon(told)).toBe(true)
  })

  it('tells of a cancellation, of a commit nobody knows the end of, of a look, and of its own withdrawal', async () => {
    const ways: readonly ((f: ReturnType<typeof provider>) => unknown)[] = [
      f => f.service.cancel({ ...access, ref: request().ref, operation }),
      f => f.look(),
      f => f.withdraw(),
    ]
    for (const way of ways) {
      const f = provider()
      ok(await f.service.admit({ ...access, request: request() }))
      const told = f.service.settled({ ...access, ref: request().ref })
      expect(await settledSoon(told)).toBe(false)
      await way(f)
      expect(await settledSoon(told)).toBe(true)
    }
    const store = memory()
    let lose = false
    const f = provider({
      store: {
        ...store,
        async change(item, decide) {
          const changed = await store.change(item, decide)
          return lose ? fail({ kind: 'commit-unknown', ref: item, operation: 'lost' }) : changed
        },
      },
    })
    ok(await f.service.admit({ ...access, request: request() }))
    const told = f.service.settled({ ...access, ref: request().ref })
    expect(await settledSoon(told)).toBe(false)
    lose = true
    expect(await f.reconcile(request().ref)).toHaveProperty('failure')
    expect(await settledSoon(told)).toBe(true)
  })
})
