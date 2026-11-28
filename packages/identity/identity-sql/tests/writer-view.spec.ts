import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createWriterView, type Told } from '../src/writer-view.ts'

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

  it('refuses a bound that is not a whole number above zero', () => {
    expect(() => createWriterView<number>(0)).toThrow(RangeError)
    expect(() => createWriterView<number>(1.5)).toThrow(RangeError)
  })
})
