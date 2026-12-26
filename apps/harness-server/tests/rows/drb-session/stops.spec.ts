// @module-tag slow
// Opens a real SQLite storage with its worker threads, and again from the disk as each stop left it.
import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import {
  markReadonly,
  type Actor,
  type AttachInput,
  type AttachOperation,
} from '@omne-harness/drb-contract'
import {
  dropRoots,
  newRoot,
  openTwoStores,
  PERSON,
  SESSION,
  workspace,
  type Ending,
  type Flaw,
  type Place,
  type Stop,
  type TwoStores,
} from './two-stores.ts'

const AGENT: Actor = { kind: 'agent', principal: 'person-1', consumer: SESSION }
const roots: string[] = []
const open: TwoStores[] = []
async function opened(root: string, flaw?: Flaw): Promise<TwoStores> {
  roots.push(root)
  const world = await openTwoStores(root, flaw)
  open.push(world)
  return world
}
const closeAll = async () => {
  await Promise.all(open.splice(0).map(world => world.close()))
  dropRoots(roots.splice(0))
}
afterEach(closeAll)

const attach = (name: Place, readonly = false): AttachOperation => ({
  kind: 'attach',
  what: markReadonly(workspace(name), readonly),
})
const detach = (name: Place): AttachOperation => ({ kind: 'detach', what: workspace(name) })
const mark = (name: Place): AttachOperation => ({
  kind: 'set-readonly',
  what: workspace(name),
  readonly: true,
})

type Case = Readonly<{
  /** What was attached, and answered, before. */
  given: readonly AttachOperation[]
  /** What a stop may come in. */
  asked(world: TwoStores): Promise<unknown>
  before: string
  after: string
  /** What it may come to besides, when it stopped before all of it was written. */
  also?: string
}>

const ask =
  (operation: AttachOperation, by = PERSON) =>
  (world: TwoStores) =>
    world.change(operation, 'asked', by)

const CASES: Readonly<Record<string, Case>> = {
  'a second is attached': {
    given: [attach('one')],
    asked: ask(attach('two')),
    before: 'one',
    after: 'one, two',
  },
  'the only one is marked for reading only': {
    given: [attach('one')],
    asked: ask(mark('one')),
    before: 'one',
    after: 'one (read)',
  },
  'one of two is taken away': {
    given: [attach('one'), attach('two')],
    asked: ask(detach('one')),
    before: 'one, two',
    after: 'two',
  },
  'the last is taken away': {
    given: [attach('one')],
    asked: ask(detach('one')),
    before: 'one',
    after: '',
  },
  'a third joins the two there are': {
    given: [attach('one'), attach('two')],
    asked: ask(attach('three', true)),
    before: 'one, two',
    after: 'one, two, three (read)',
  },
  'a person has it work elsewhere while a second is attached': {
    given: [attach('one')],
    async asked(world) {
      world.before(() => world.switchTo('three', 'switched'))
      await world.change(attach('two'), 'asked')
    },
    before: 'one',
    after: 'three',
    also: 'one, two',
  },
}

/** What is wrong once the storage of a stop was opened again and what was owed done. */
async function wrongAt(
  stop: Awaited<ReturnType<typeof stopsOf>>[number],
  { before, after, also }: Case,
  flaw?: Flaw,
): Promise<readonly string[]> {
  const again = await opened(stop.root, flaw)
  const { unread } = await again.recover()
  const { attached, limited, dangles, unused } = await again.standing()
  const repeated = await again.again(stop.input)
  const answered = stop.answered.some(each => each === 'asked: done' || each === 'switched: done')
  return [
    ...(answered && attached !== after ? [`answered, and yet [${attached}] is attached`] : []),
    ...([before, after, also].includes(attached) ? [] : [`[${attached}] is attached`]),
    ...(attached === after && repeated.kind !== 'done' && !after.includes('three')
      ? ['it is attached, and asked again it says it is not']
      : []),
    ...(limited ? [] : ['nothing limits what may be written']),
    ...(dangles ? ['it selects one that is not in use'] : []),
    ...(unused === 0 ? [] : ['one is listed that nobody uses']),
    ...unread.map(({ reason }) => `the pass could not read: ${reason}`),
  ]
}

async function stopsOf(
  { given, asked }: Case,
  flaw?: Flaw,
): Promise<readonly (Stop & Readonly<{ input: AttachInput }>)[]> {
  const world = await opened(newRoot(), flaw)
  await world.createSession()
  for (const [at, operation] of given.entries())
    expect((await world.change(operation, `given ${String(at)}`)).kind).toBe('done')
  await world.sync()
  world.watch()
  await asked(world)
  const input = world.last()
  return world.stops.map(stop => ({ ...stop, input }))
}

/** Each stop is a disk of its own: a few of them at a time. */
async function atEach<S, T>(stops: readonly S[], run: (stop: S) => Promise<T>): Promise<T[]> {
  const found: T[] = []
  for (let at = 0; at < stops.length; at += 4)
    found.push(...(await Promise.all(stops.slice(at, at + 4).map(run))))
  return found
}

async function wrongIn(each: Case, flaw?: Flaw): Promise<readonly string[]> {
  const said = await atEach(await stopsOf(each, flaw), async stop =>
    (await wrongAt(stop, each, flaw)).map(what => `${stop.after}, ${stop.by}: ${what}`),
  )
  return said.flat()
}

describe('a change of what is attached, stopped after each commit and each answer, and started again', () => {
  it.each(Object.entries(CASES))(
    'ends one way or the other, holds what was answered and leaves nothing over: %s',
    async (_name, each) => {
      expect(await wrongIn(each)).toEqual([])
    },
    120_000,
  )

  it('ends attached wherever it stopped once the DRB of the two is written, with nobody asking again', async () => {
    const stops = await stopsOf(CASES['a second is attached']!)
    const found = await atEach(stops, async ({ after, by, answered, root }) => {
      const again = await opened(root)
      await again.recover()
      const { attached } = await again.standing()
      return `${after}, ${by}, answered [${answered.slice(1).join(', ')}]: ${attached}`
    })
    const at = (after: string, answered = '') =>
      (['kill', 'power cut'] as const).map(
        by => `${after}, ${by}, answered [${answered}]: one, two`,
      )
    expect(found).toEqual([
      ...at('drb.attach'),
      ...at('session'),
      ...at('the session is on disk'),
      ...at('the session answers done'),
      ...at('drb.note'),
      ...at('drb.attachEnd'),
      ...at('the answer to asked', 'asked: done'),
    ])
  }, 120_000)

  it('is not done twice when it is asked again under its key, before anything was finished or after', async () => {
    await atEach(await stopsOf(CASES['a second is attached']!), async ({ root, input }) => {
      const again = await opened(root)
      const { kind } = await again.again({ ...input, operation: attach('two') })
      expect(kind).toBe('done')
      await again.recover()
      expect(await again.standing()).toEqual({
        attached: 'one, two',
        limited: true,
        dangles: false,
        unused: 0,
      })
    })
  }, 120_000)

  // What each part of the way across the two storages is for: without it the same stops go wrong.
  it.each([
    ['todo', 'a second is attached', 'one is listed that nobody uses'],
    ['gate', 'a second is attached', 'answered, and yet [one] is attached'],
    ['key', 'a second is attached', 'asked again it says it is not'],
  ] as const)(
    'goes wrong without the %s: %s',
    async (flaw, name, said) => {
      const wrong = await wrongIn(CASES[name]!, flaw)
      expect(wrong.some(each => each.endsWith(said))).toBe(true)
    },
    120_000,
  )
})

describe('what an agent may write after a stop', () => {
  it('is never more than before: one for reading only that it took away does not come back to be written', async () => {
    const stops = await stopsOf({
      given: [attach('one'), attach('two', true)],
      asked: ask(detach('two'), AGENT),
      before: 'one, two (read)',
      after: 'one',
    })
    await atEach(stops, async ({ root }) => {
      const again = await opened(root)
      await again.recover()
      const answer = await again.change(attach('two'), 'back', AGENT)
      const still = answer.kind === 'done' ? answer.value.still.map(each => each.marked) : []
      const { attached } = await again.standing()
      expect(attached.includes('two (read)') || still.includes('two')).toBe(true)
    })
  }, 120_000)
})

describe('what a person lets go of, stopped after each commit and each answer', () => {
  it('is let go of when it was answered, and by asking once more when it was not', async () => {
    const world = await opened(newRoot())
    await world.createSession()
    const given = [attach('one'), attach('two', true)]
    for (const [at, operation] of given.entries())
      expect((await world.change(operation, `given ${String(at)}`)).kind).toBe('done')
    // The session leaves the DRB that marks it, and comes to another that marks it too.
    await world.switchTo('three', 'left')
    expect((await world.change(attach('two', true), 'again')).kind).toBe('done')
    const seen = (await world.held()).map(each => each.mark)
    expect(seen).toHaveLength(2)
    await world.sync()
    world.watch()
    const free = { kind: 'set-readonly', what: workspace('two'), readonly: false } as const
    await world.change(free, 'let go', PERSON, seen)
    const found = await atEach(world.stops, async ({ after, by, answered, root }) => {
      const again = await opened(root)
      await again.recover()
      const left = async () => [(await again.held()).length, (await again.standing()).attached]
      const before = await left()
      const done = answered.includes('let go: done')
      if (!done) await again.change(free, 'let go again', PERSON, seen)
      return [after, by, done, before, await left()] as const
    })
    const FREE = [0, 'three, two']
    for (const [after, by, done, before, now] of found) {
      expect([after, by, now]).toEqual([after, by, FREE])
      if (done) expect([after, by, before]).toEqual([after, by, FREE])
    }
    // Between the session and the DRB it shows for reading only still.
    expect(
      found.some(([, , , before]) => before[0] === 1 && before[1] === 'three, two (read)'),
    ).toBe(true)
  }, 120_000)
})

type Step = Readonly<{
  what: 'attach' | 'attach to read' | 'detach' | 'switch'
  name: Place
  /** Which stop of the step it goes on from; past the last one it is not stopped. */
  stop: number
  by: Ending
}>
const step: fc.Arbitrary<Step> = fc.record({
  what: fc.constantFrom('attach', 'attach', 'attach to read', 'detach', 'switch'),
  name: fc.constantFrom('one', 'two', 'three'),
  stop: fc.nat(9),
  by: fc.constantFrom('kill', 'power cut'),
})

/** Plays the steps, going on after each from the disk one of its stops left, and says what is wrong on the way. */
async function played(steps: readonly Step[]): Promise<readonly string[]> {
  let world = await opened(newRoot())
  await world.createSession()
  await world.change(attach('one'), 'first')
  const wrong: string[] = []
  for (const [at, { what, name, stop, by }] of steps.entries()) {
    const request = `step ${String(at)}`
    const before = await world.standing()
    world.watch((seen, how) => Math.floor(seen / 2) === stop && how === by)
    if (what === 'switch') await world.switchTo(name, request)
    else if (what === 'detach') await world.change(detach(name), request)
    else await world.change(attach(name, what === 'attach to read'), request)
    const after = await world.standing()
    const [stopped] = world.stops
    if (stopped === undefined) {
      world.watch(() => false)
      if (after.dangles) wrong.push(`${request}: it selects one that is not in use`)
      continue
    }
    world = await opened(stopped.root)
    await world.recover()
    const now = await world.standing()
    const answered = stopped.answered.includes(`${request}: done`)
    const holds = answered
      ? now.attached === after.attached
      : [before.attached, after.attached].includes(now.attached)
    if (!holds)
      wrong.push(`${request}, ${stopped.after}, ${by}: [${now.attached}] after [${after.attached}]`)
    if (now.dangles) wrong.push(`${request}: it selects one that is not in use`)
    if (now.unused > 0) wrong.push(`${request}: one is listed that nobody uses`)
    if (!now.limited) wrong.push(`${request}: nothing limits what may be written`)
  }
  return wrong
}

// The same over many more orders, and without each part of the way, is in packages/drb/drb/tests/stops.property.spec.ts.
describe('one change after another, stopped anywhere', () => {
  const steps = fc.array(step, { minLength: 3, maxLength: 6 })
  it('keeps what was answered, selects only what is in use and leaves nothing over', async () => {
    const each = fc.asyncProperty(steps, async given => {
      try {
        expect(await played(given)).toEqual([])
      } finally {
        await closeAll()
      }
    })
    await fc.assert(each, { numRuns: 8, endOnFailure: true })
  }, 120_000)
})
