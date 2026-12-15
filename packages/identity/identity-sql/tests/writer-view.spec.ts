import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { CommitResultV2, SqlStorage } from '@omne-harness/sql-contract'
import { createWriterView, throughView, writerViewOf, type Told } from '../src/writer-view.ts'

type Commit = Readonly<{ told: Told; applies: boolean }>

const COMMITS: readonly Commit[] = [
  { told: 'applied', applies: true },
  { told: 'not-applied', applies: false },
  { told: 'unknown', applies: true },
  { told: 'unknown', applies: false },
]

type Act = Readonly<{ kind: 'read' }> | Readonly<{ kind: 'commit'; commit: Commit }>

const acts = fc.array(
  fc.oneof(
    { weight: 3, arbitrary: fc.constant<Act>({ kind: 'read' }) },
    {
      weight: 2,
      arbitrary: fc.constantFrom(...COMMITS).map((commit): Act => ({ kind: 'commit', commit })),
    },
  ),
  { minLength: 1, maxLength: 12 },
)

type World = Readonly<{
  view: ReturnType<typeof createWriterView<number>>
  stored: () => number
  hits: () => number
  read: () => Promise<void>
  commit: (commit: Commit) => Promise<void>
}>

function worldOf(scheduler: fc.Scheduler, entries?: number): World {
  const view = createWriterView<number>(entries)
  let stored = 0
  let hits = 0
  const turn = (label: string): Promise<void> => scheduler.schedule(Promise.resolve(), label)
  return {
    view,
    stored: () => stored,
    hits: () => hits,
    async read() {
      await turn('a read begins')
      const held = view.hit('k')
      if (held !== undefined) {
        hits += 1
        expect(held).toBe(stored)
        return
      }
      const begun = view.begin()
      await turn('the store answers')
      const answer = stored
      await turn('the answer arrives')
      view.keep('k', answer, begun)
    },
    async commit({ told, applies }) {
      await turn('a commit begins')
      view.sent()
      const land = async (): Promise<void> => {
        await turn('the store decides')
        if (applies) stored += 1
      }
      if (told === 'unknown') {
        void land()
        await turn('the writer is told')
      } else {
        await land()
        await turn('the writer is told')
      }
      view.told(told)
    },
  }
}

const settled = (scheduler: fc.Scheduler, running: Promise<void>): Promise<void> =>
  scheduler.waitFor(running)

describe('a view the only writer keeps of what it stored', () => {
  it('answers from the view only what the store holds at that moment, whatever the interleaving', async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), acts, async (scheduler, plan) => {
        const world = worldOf(scheduler)
        const running = plan.map(act =>
          act.kind === 'read' ? world.read() : world.commit(act.commit),
        )
        await scheduler.waitFor(Promise.all(running))
        const doubted = plan.some(act => act.kind === 'commit' && act.commit.told === 'unknown')
        await settled(scheduler, world.read())
        const before = world.hits()
        await settled(scheduler, world.read())
        expect(world.hits() - before).toBe(doubted ? 0 : 1)
      }),
      { numRuns: 1000 },
    )
  })

  it('reads the store once, however often it is asked while nothing is committed', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.scheduler(),
        fc.integer({ min: 1, max: 64 }),
        async (scheduler, reads) => {
          const world = worldOf(scheduler)
          await settled(scheduler, world.read())
          for (let index = 0; index < reads * 2; index += 1) await settled(scheduler, world.read())
          expect(world.hits()).toBe(reads * 2)
        },
      ),
    )
  })

  it('does not keep an answer that was asked before a commit was told and arrived after it', () => {
    const view = createWriterView<number>()
    const begun = view.begin()
    view.sent()
    view.told('applied')
    view.keep('k', 0, begun)
    expect(view.hit('k')).toBeUndefined()
  })

  it('does not answer from the view while a commit is on its way, and does again once it is told not applied', () => {
    const view = createWriterView<number>()
    view.keep('k', 7, view.begin())
    expect(view.hit('k')).toBe(7)
    view.sent()
    expect(view.hit('k')).toBeUndefined()
    view.keep('k', 8, view.begin())
    view.told('not-applied')
    expect(view.hit('k')).toBe(7)
  })

  it('empties itself when a commit applied, and keeps what is read after that', () => {
    const view = createWriterView<number>()
    view.keep('a', 1, view.begin())
    view.keep('b', 2, view.begin())
    view.sent()
    view.told('applied')
    expect([view.hit('a'), view.hit('b')]).toEqual([undefined, undefined])
    view.keep('a', 3, view.begin())
    expect(view.hit('a')).toBe(3)
  })

  it('waits for every commit on its way, not only the last one sent', () => {
    const view = createWriterView<number>()
    view.keep('k', 1, view.begin())
    view.sent()
    view.sent()
    view.told('not-applied')
    expect(view.hit('k')).toBeUndefined()
    view.told('not-applied')
    expect(view.hit('k')).toBe(1)
  })

  it('never answers again once an outcome stayed unknown', () => {
    const view = createWriterView<number>()
    view.keep('k', 1, view.begin())
    view.sent()
    view.told('unknown')
    expect(view.hit('k')).toBeUndefined()
    view.keep('k', 2, view.begin())
    expect(view.hit('k')).toBeUndefined()
    view.sent()
    view.told('applied')
    view.keep('k', 3, view.begin())
    expect(view.hit('k')).toBeUndefined()
  })

  it('holds no more keys than its bound, and lets the one kept longest go first', () => {
    const view = createWriterView<number>(2)
    for (const [key, value] of [
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ] as const)
      view.keep(key, value, view.begin())
    expect([view.hit('a'), view.hit('b'), view.hit('c')]).toEqual([undefined, 2, 3])
    view.keep('b', 4, view.begin())
    expect([view.hit('b'), view.hit('c')]).toEqual([4, 3])
  })

  it('answers for a position only what was read at it or after it, in the same numbering', () => {
    const view = createWriterView<string>()
    const at = { generation: 7, seq: 4 }
    view.keep('a', 'read at 4', view.begin(), at)
    expect(view.hit('a')).toBe('read at 4')
    expect(view.hit('a', { generation: 7, seq: 4 })).toBe('read at 4')
    expect(view.hit('a', { generation: 7, seq: 3 })).toBe('read at 4')
    expect(view.hit('a', { generation: 7, seq: 5 })).toBeUndefined()
    expect(view.hit('a', { generation: 8, seq: 0 })).toBeUndefined()
    expect(view.hit('a', { generation: 6, seq: 9 })).toBeUndefined()
    view.keep('b', 'read with no position', view.begin())
    expect(view.hit('b')).toBe('read with no position')
    expect(view.hit('b', { generation: 7, seq: 0 })).toBeUndefined()
  })

  it('refuses a bound that is not a whole number above zero', () => {
    expect(() => createWriterView<number>(0)).toThrow(RangeError)
    expect(() => createWriterView<number>(1.5)).toThrow(RangeError)
  })
})

describe('what a view hears of the commits that go through it', () => {
  const answering = (commit: SqlStorage['commit']): SqlStorage => ({
    database: {},
    registerCombination: () => Promise.reject(new Error('not asked in this test')),
    query: () => Promise.reject(new Error('not asked in this test')),
    read: () => Promise.reject(new Error('not asked in this test')),
    commit,
  })
  const result = (value: object): CommitResultV2 => value as CommitResultV2
  const after = async (commit: SqlStorage['commit']): Promise<'kept' | 'emptied' | 'in doubt'> => {
    const view = createWriterView<number>()
    view.keep('k', 1, view.begin())
    await throughView(answering(commit), view)
      .commit({} as Parameters<SqlStorage['commit']>[0])
      .catch(() => undefined)
    if (view.hit('k') === 1) return 'kept'
    view.keep('k', 2, view.begin())
    return view.hit('k') === 2 ? 'emptied' : 'in doubt'
  }

  it.each([
    ['committed', { kind: 'committed', recalled: false }, 'emptied'],
    ['rolled back', { kind: 'rolled_back' }, 'kept'],
    ['refused for its identity', { kind: 'identity_conflict' }, 'kept'],
    ['refused before it ran', { kind: 'rejected_before_accept', reason: 'closing' }, 'kept'],
    [
      'refused because another writer is the current one',
      { kind: 'rejected_before_accept', reason: 'writer_not_current' },
      'in doubt',
    ],
    ['of unknown outcome', { kind: 'unknown' }, 'in doubt'],
  ] as const)('a commit %s leaves the view %s', async (_name, told, expected) => {
    expect(await after(() => Promise.resolve(result(told)))).toBe(expected)
  })

  it('a commit that throws leaves the view in doubt, and the error reaches the caller', async () => {
    expect(await after(() => Promise.reject(new Error('the connection broke')))).toBe('in doubt')
    await expect(
      throughView(
        answering(() => Promise.reject(new Error('the connection broke'))),
        createWriterView<number>(),
      ).commit({} as Parameters<SqlStorage['commit']>[0]),
    ).rejects.toThrow('the connection broke')
  })

  it('hands the result of the commit back unchanged, and passes the other three operations through', async () => {
    const told = result({ kind: 'committed', recalled: false })
    const asked: string[] = []
    const storage: SqlStorage = {
      database: {},
      registerCombination: input => {
        asked.push(`register ${JSON.stringify(input)}`)
        return Promise.resolve('registered' as never)
      },
      query: input => {
        asked.push(`query ${JSON.stringify(input)}`)
        return Promise.resolve('queried' as never)
      },
      read: (input, options) => {
        asked.push(`read ${JSON.stringify(input)} ${JSON.stringify(options)}`)
        return Promise.resolve('read' as never)
      },
      commit: () => Promise.resolve(told),
    }
    const through = throughView(storage, createWriterView<number>())
    expect(through.database).toBe(storage.database)
    expect(await through.commit({} as Parameters<SqlStorage['commit']>[0])).toBe(told)
    expect(await through.registerCombination({ a: 1 } as never)).toBe('registered')
    expect(await through.query({ b: 2 } as never)).toBe('queried')
    expect(await through.read({ c: 3 } as never, { d: 4 } as never)).toBe('read')
    expect(asked).toEqual(['register {"a":1}', 'query {"b":2}', 'read {"c":3} {"d":4}'])
  })
})

describe('the view of a database', () => {
  const storageOn = (database: object): SqlStorage => ({ database }) as unknown as SqlStorage

  it('is one view for every provider on that database, and another for another database', () => {
    const database = {}
    const view = writerViewOf<number>(storageOn(database))
    expect(writerViewOf<number>(storageOn(database))).toBe(view)
    expect(writerViewOf<number>(storageOn({}))).not.toBe(view)
  })
})

describe('the bound of a view', () => {
  it('keeps a key that is kept again as the newest: the one kept longest ago goes first', () => {
    const view = createWriterView<number>(2)
    view.keep('a', 1, view.begin())
    view.keep('b', 2, view.begin())
    view.keep('b', 3, view.begin())
    expect([view.hit('a'), view.hit('b')]).toEqual([1, 3])
  })

  it('holds one key under a bound of one, and says what a bound has to be', () => {
    const view = createWriterView<number>(1)
    view.keep('a', 1, view.begin())
    expect(view.hit('a')).toBe(1)
    expect(() => createWriterView<number>(0)).toThrow(
      'a view holds a whole number of keys above zero, got 0',
    )
  })
})
