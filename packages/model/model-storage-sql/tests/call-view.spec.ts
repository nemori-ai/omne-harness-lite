import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ModelCallId } from '@omne-harness/model-contract'
import type { CommitResultV2, SqlStorage } from '@omne-harness/sql-contract'
import { callViewOf, createCallView, toldOf, type CallTold } from '../src/call-view.ts'
import { createSqlModelCommands } from '../src/index.ts'
import {
  callId,
  coreOptions,
  DIGEST,
  lookup,
  opId,
  sqliteStorage,
  tenantOf,
  textOf,
  type Principal,
} from './fixture.ts'

const A = tenantOf('a')
const CALL = 'model.call'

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
  const commandsOver = (storage: SqlStorage) =>
    createSqlModelCommands<Principal>({
      ...core.options,
      storage,
      domains: lookup([textOf(A)], 'shared'),
      requestChunkBytes: 65536,
      combination: { combinationVersion: 'v1', manifestDigest: DIGEST },
    }).commands
  const commands = commandsOver(over(sqlite.storage.database))
  const access = (call: ModelCallId) => {
    const { principal, tenant } = core.admitOf(A, call, opId('unused'))
    return { principal, tenant, call }
  }
  return {
    sqlite,
    commands,
    reads: () => reads,
    admit: (name: string, operation = `admit-${name}`) =>
      commands.admit(core.admitOf(A, callId(name), opId(operation))),
    // Commands on a database object of their own write the store without telling this view.
    admitApart: (name: string) =>
      commandsOver(over({})).admit(core.admitOf(A, callId(name), opId(`admit-${name}`))),
    dispatches: (name: string) => commands.dispatches(access(callId(name))),
    // Commands on a database object of their own hold no view of this store: they answer what the store holds.
    fromTheStore: (name: string) => commandsOver(over({})).dispatches(access(callId(name))),
  }
}

type World = ReturnType<typeof world>

async function readsOf(w: World, work: () => Promise<unknown>): Promise<number> {
  const before = w.reads()
  await work()
  return w.reads() - before
}

describe('the records of a call, answered from the view of the writer of the model store', () => {
  it('cites as many earlier calls as it likes: one it did not write is read from the store once, one it wrote is not read', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 4 }), async calls => {
        const w = world()
        const names = Array.from({ length: calls * 2 }, (_, at) => `c${String(at)}`)
        const cite = async (count: number): Promise<void> => {
          for (const name of names.slice(0, count))
            expect(await w.dispatches(name)).toEqual({ ok: [] })
        }
        for (const name of names.slice(0, calls))
          expect(await w.admitApart(name)).toHaveProperty('ok')
        expect(await readsOf(w, () => cite(calls))).toBe(calls)
        expect(await readsOf(w, () => cite(calls))).toBe(0)
        for (const name of names.slice(calls)) expect(await w.admit(name)).toHaveProperty('ok')
        expect(await readsOf(w, () => cite(calls * 2))).toBe(0)
      }),
      { numRuns: 12 },
    )
  })

  it('is what commands that read the store every time answer, after any run of admissions, lost replies and refusals', async () => {
    const act = fc.oneof(
      { weight: 5, arbitrary: fc.record({ kind: fc.constant('read' as const), call: fc.nat(3) }) },
      { weight: 4, arbitrary: fc.record({ kind: fc.constant('admit' as const), call: fc.nat(3) }) },
      {
        weight: 1,
        arbitrary: fc.record({
          kind: fc.constant('fault' as const),
          fault: fc.constantFrom('lost' as const, 'refused' as const),
        }),
      },
    )
    await fc.assert(
      fc.asyncProperty(fc.array(act, { minLength: 1, maxLength: 24 }), async plan => {
        const w = world()
        const same = async (name: string): Promise<void> => {
          expect(await w.dispatches(name)).toEqual(await w.fromTheStore(name))
        }
        const all = async (): Promise<void> => {
          for (let at = 0; at <= 3; at += 1) await same(`c${String(at)}`)
        }
        await all()
        for (const [at, step] of plan.entries()) {
          if (step.kind === 'read') await same(`c${String(step.call)}`)
          else if (step.kind === 'fault') {
            if (step.fault === 'lost') w.sqlite.hooks.loseNextReply = true
            else w.sqlite.hooks.rejectNext = 'queue_full'
          } else {
            await w.admit(`c${String(step.call)}`, `admit-${String(at)}`)
            await all()
          }
        }
        await all()
      }),
      { numRuns: 60 },
    )
  })

  it('a write of a call answers its next read from what the write carried: the store is not asked', async () => {
    const w = world()
    await w.admit('x')
    expect(await readsOf(w, () => w.dispatches('x'))).toBe(0)
    expect(await w.dispatches('x')).toEqual(await w.fromTheStore('x'))
  })

  it('two writes of one call on the way together keep neither carried answer, whichever is told first', () => {
    for (const order of [
      ['first', 'second'],
      ['second', 'first'],
    ] as const) {
      const view = createCallView()
      view.sent('k')
      view.sent('k')
      for (const told of order) view.told('k', 'decided', told)
      expect(view.hit('k')).toBeUndefined()
      view.sent('k')
      view.told('k', 'decided', 'alone')
      expect(view.hit('k')).toBe('alone')
    }
  })

  it('a write whose outcome is unknown keeps nothing it carried, and its call is not answered from the view again', () => {
    const view = createCallView()
    view.sent('k')
    view.told('k', 'unknown', 'carried')
    expect(view.hit('k')).toBeUndefined()
    view.sent('k')
    view.told('k', 'decided', 'later')
    expect(view.hit('k')).toBeUndefined()
  })

  it('a write of one call leaves what is held of another as it is', async () => {
    const w = world()
    await w.admit('x')
    await w.dispatches('x')
    await w.admit('y')
    expect(await readsOf(w, () => w.dispatches('x'))).toBe(0)
  })

  it('once the outcome of a write of a call stayed unknown, that call is read from the store every time, and another is not', async () => {
    const w = world()
    await w.admit('x')
    await w.admit('y')
    await w.dispatches('y')
    w.sqlite.hooks.loseNextReply = true
    await w.admit('z')
    expect(await readsOf(w, () => w.dispatches('z'))).toBeGreaterThanOrEqual(1)
    expect(await readsOf(w, () => w.dispatches('z'))).toBeGreaterThanOrEqual(1)
    expect(await readsOf(w, () => w.dispatches('y'))).toBe(0)
  })

  it('hands out what it holds anew each time: a reader that changes its answer changes no later one', async () => {
    const w = world()
    await w.admit('x')
    const first = await w.dispatches('x')
    if (!('ok' in first)) throw new Error('no records')
    ;(first.ok as unknown[]).push('changed')
    expect(await w.dispatches('x')).toEqual({ ok: [] })
  })
})

describe('the view of the call records', () => {
  type Commit = Readonly<{ told: CallTold; applies: boolean }>
  const COMMITS: readonly Commit[] = [
    { told: 'decided', applies: true },
    { told: 'decided', applies: false },
    { told: 'unknown', applies: true },
    { told: 'unknown', applies: false },
  ]
  type Act =
    | Readonly<{ kind: 'read'; key: string }>
    | Readonly<{ kind: 'commit'; key: string; commit: Commit }>
  const key = fc.constantFrom('a', 'b')
  const acts = fc.array(
    fc.oneof(
      { weight: 3, arbitrary: key.map((at): Act => ({ kind: 'read', key: at })) },
      {
        weight: 2,
        arbitrary: fc
          .tuple(key, fc.constantFrom(...COMMITS))
          .map(([at, commit]): Act => ({ kind: 'commit', key: at, commit })),
      },
    ),
    { minLength: 1, maxLength: 14 },
  )

  it('answers of a call only what the store holds of it at that moment, whatever the interleaving', async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), acts, async (scheduler, plan) => {
        const view = createCallView()
        const stored = new Map<string, number>()
        const turn = (label: string): Promise<void> => scheduler.schedule(Promise.resolve(), label)
        const of = (at: string): string => String(stored.get(at) ?? 0)
        let hits = 0
        const read = async (at: string): Promise<void> => {
          await turn('a read begins')
          const held = view.hit(at)
          if (held !== undefined) {
            hits += 1
            expect(held).toBe(of(at))
            return
          }
          const begun = view.begin()
          await turn('the store answers')
          const answer = of(at)
          await turn('the answer arrives')
          view.keep(at, answer, begun)
        }
        const commit = async (at: string, { told, applies }: Commit): Promise<void> => {
          await turn('a commit begins')
          view.sent(at)
          const land = async (): Promise<void> => {
            await turn('the store decides')
            if (applies) stored.set(at, (stored.get(at) ?? 0) + 1)
          }
          if (told === 'unknown') void land()
          else await land()
          await turn('the writer is told')
          view.told(at, told)
        }
        await scheduler.waitFor(
          Promise.all(
            plan.map(act => (act.kind === 'read' ? read(act.key) : commit(act.key, act.commit))),
          ),
        )
        for (const at of ['a', 'b']) {
          const doubted = plan.some(
            act => act.kind === 'commit' && act.key === at && act.commit.told === 'unknown',
          )
          await scheduler.waitFor(read(at))
          const before = hits
          await scheduler.waitFor(read(at))
          expect(hits - before).toBe(doubted ? 0 : 1)
        }
      }),
      { numRuns: 1000 },
    )
  })

  it('does not keep an answer asked before a write of any call was decided and arrived after it', () => {
    const view = createCallView()
    const begun = view.begin()
    view.sent('b')
    view.told('b', 'decided')
    view.keep('a', '0', begun)
    expect(view.hit('a')).toBeUndefined()
  })

  it('does not answer of a call while a write of it is on its way, and does of another', () => {
    const view = createCallView()
    view.keep('a', '1', view.begin())
    view.keep('b', '2', view.begin())
    view.sent('a')
    view.sent('a')
    expect([view.hit('a'), view.hit('b')]).toEqual([undefined, '2'])
    view.keep('a', '3', view.begin())
    view.told('a', 'decided')
    view.keep('a', '4', view.begin())
    expect(view.hit('a')).toBeUndefined()
    view.told('a', 'decided')
    view.keep('a', '5', view.begin())
    expect(view.hit('a')).toBe('5')
  })

  it('lets go of a call whose write was decided either way, and never holds again a call whose write stayed unknown', () => {
    const view = createCallView()
    view.keep('a', '1', view.begin())
    view.keep('b', '2', view.begin())
    view.sent('a')
    view.told('a', 'decided')
    expect([view.hit('a'), view.hit('b')]).toEqual([undefined, '2'])
    view.keep('a', '3', view.begin())
    expect(view.hit('a')).toBe('3')
    view.sent('b')
    view.told('b', 'unknown')
    view.keep('b', '4', view.begin())
    expect(view.hit('b')).toBeUndefined()
    expect(view.size).toBe(1)
  })

  it('holds no more calls and no more bytes than its bounds, lets the one least lately asked go first, and keeps no call over the size of one', () => {
    const view = createCallView({ calls: 2, bytes: 10, callBytes: 6 })
    view.keep('a', 'aaaa', view.begin())
    view.keep('b', 'bbbb', view.begin())
    expect(view.hit('a')).toBe('aaaa')
    view.keep('c', 'cccc', view.begin())
    expect([view.hit('a'), view.hit('b'), view.hit('c')]).toEqual(['aaaa', undefined, 'cccc'])
    expect([view.size, view.bytes]).toEqual([2, 8])
    view.keep('d', 'ddddddd', view.begin())
    expect(view.hit('d')).toBeUndefined()
    view.keep('c', 'cc', view.begin())
    expect([view.hit('c'), view.bytes]).toEqual(['cc', 6])
    view.keep('e', 'e', view.begin())
    expect([view.hit('a'), view.hit('c'), view.hit('e')]).toEqual([undefined, 'cc', 'e'])
    expect([view.size, view.bytes]).toEqual([2, 3])
  })

  it('refuses a bound that is not a whole number, zero or more', () => {
    expect(() => createCallView({ calls: -1 })).toThrow(RangeError)
    expect(() => createCallView({ bytes: 1.5 })).toThrow(RangeError)
    expect(() => createCallView({ callBytes: Number.NaN })).toThrow(RangeError)
  })

  it('names the bound it refuses', () => {
    expect(() => createCallView({ calls: -1 })).toThrow(
      'callView.calls must be a whole number >= 0, got -1',
    )
    expect(() => createCallView({ bytes: 1.5 })).toThrow(
      'callView.bytes must be a whole number >= 0, got 1.5',
    )
    expect(() => createCallView({ callBytes: -2 })).toThrow(
      'callView.callBytes must be a whole number >= 0, got -2',
    )
  })

  it('lets calls go by the bytes alone when the count allows more, and holds exactly its bounds', () => {
    const view = createCallView({ calls: 10, bytes: 10, callBytes: 6 })
    view.keep('a', 'aaaaa', view.begin())
    view.keep('b', 'bbbbb', view.begin())
    expect([view.size, view.bytes]).toEqual([2, 10])
    view.keep('c', 'cccccc', view.begin())
    expect([view.hit('a'), view.hit('b'), view.hit('c')]).toEqual([undefined, undefined, 'cccccc'])
    expect([view.size, view.bytes]).toEqual([1, 6])
  })
})

describe('what the view is told of a commit', () => {
  const result = (value: object): CommitResultV2 => value as CommitResultV2

  it.each([
    ['committed', { kind: 'committed', recalled: false }, 'decided'],
    ['rolled back', { kind: 'rolled_back' }, 'decided'],
    ['refused for its identity', { kind: 'identity_conflict' }, 'decided'],
    ['refused before it ran', { kind: 'rejected_before_accept', reason: 'closing' }, 'decided'],
    [
      'refused because another writer is the current one',
      { kind: 'rejected_before_accept', reason: 'writer_not_current' },
      'unknown',
    ],
    ['of unknown outcome', { kind: 'unknown' }, 'unknown'],
    [
      'of unknown outcome that names a reason of a refusal',
      { kind: 'unknown', reason: 'writer_not_current' },
      'unknown',
    ],
  ] as const)('a commit %s is told as %s', (_name, told, expected) => {
    expect(toldOf(result(told))).toBe(expected)
  })
})

describe('the view of a database', () => {
  const storageOn = (database: object): SqlStorage => ({ database }) as unknown as SqlStorage

  it('is one view for every storage on that database, and another for another database', () => {
    const database = {}
    const view = callViewOf(storageOn(database))
    expect(callViewOf(storageOn(database))).toBe(view)
    expect(callViewOf(storageOn({}))).not.toBe(view)
  })
})
