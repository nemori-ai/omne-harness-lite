import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  markReadonly,
  readsOnly,
  selectedDrb,
  type AttachInput,
  type AttachOperation,
  type Consumers,
  type DrbId,
  type Instant,
  type Selected,
  type Selecting,
} from '@omne-harness/drb-contract'
import { createDrbServices, type DrbStore, type StoreAnswer } from '../src/index.ts'
import {
  createMemoryStore,
  directoryKind,
  kindsOf,
  SESSION_SIDE,
  type MemoryStore,
} from '../src/testing/index.ts'
import { ASKER, dir, PERSON, TENANT } from './world.ts'

const HERE = 'session-1'
type Facts = ReturnType<MemoryStore['facts']>
/** The log of the session: what it selects, and the requests it did. */
type Log = Readonly<{ selected: Selected; done: ReadonlySet<string> }>
type Disk = Readonly<{ drbs: Facts; session: Log }>
type Ending = 'kill' | 'power cut'
type Stop = Readonly<{ answered: boolean; kill: Disk; 'power cut': Disk }>
/** What is left out: nobody finds what a session is still to select; it answers before its log is on disk; it is asked under another key each time. */
type Flaw = 'todo' | 'gate' | 'key'

let minted = 0

/** DRB over a store that is on disk when it answers, and one session whose log is only once it is asked to be. Each commit of either and each answer is a place to stop. */
function started(disk: Disk | null, flaw?: Flaw) {
  const store = createMemoryStore(disk === null ? undefined : new Map([[TENANT, disk.drbs]]))
  let log: Log = disk?.session ?? { selected: { kind: 'none', emptied: false }, done: new Set() }
  let synced = log
  let stops: Stop[] = []
  let answered = false
  const stopHere = () => {
    const drbs = store.facts(TENANT)
    stops.push({
      answered,
      kill: { drbs, session: log },
      'power cut': { drbs, session: synced },
    })
  }
  const watched = Object.fromEntries(
    Object.entries(store).map(([name, run]) => [
      name,
      async (...args: never[]) => {
        const before = store.commits()
        const answer = await (run as (...args: never[]) => Promise<StoreAnswer<unknown>>)(...args)
        if (store.commits() !== before) stopHere()
        return answer
      },
    ]),
  ) as unknown as DrbStore
  const sync = () => {
    if (flaw !== 'gate') synced = log
  }
  const commit = (next: Log) => {
    log = next
    stopHere()
  }
  const now = (to: Selecting): Selected => {
    if (to.kind === 'drb') return to
    if (to.kind === 'resource') return { ...to, name: to.ref.identity }
    return { kind: 'none', emptied: to.kind === 'emptied' }
  }
  const same = (a: Selected, b: Selected) => JSON.stringify(a) === JSON.stringify(b)
  let asked = 0
  let meanwhile: Selecting | null = null
  let lost = false
  const consumers: Consumers = {
    async using(_tenant, drbs) {
      sync()
      const at = selectedDrb(log.selected)
      const uses = at !== null && (drbs === 'any' || drbs.includes(at))
      return { kind: 'read', value: uses ? [{ ref: HERE, drb: at, idleSince: null }] : [] }
    },
    kept: async () => ({ kind: 'read', value: new Set() }),
    async stands() {
      sync()
      return { kind: 'read', value: { kind: 'there', archived: false, selected: log.selected } }
    },
    async selected() {
      sync()
      return { kind: 'read', value: log.selected }
    },
    lineOf: async (_tenant, consumer) => ({
      kind: 'read',
      value: { line: consumer, head: consumer },
    }),
    selectable: async (_asker, ref) => ({ kind: 'read', value: !readsOnly(ref) }),
    held: async () => ({ kind: 'read', value: [] }),
    async select(_asker, _by, _consumer, to, request, seen) {
      if (meanwhile !== null) commit({ ...log, selected: now(meanwhile) })
      meanwhile = null
      const key = flaw === 'key' ? `${request} ${String((asked += 1))}` : request
      if (!log.done.has(key)) {
        if (seen !== undefined && !same(seen, log.selected)) return { kind: 'changed' }
        commit({ selected: now(to), done: new Set([...log.done, key]) })
      }
      if (lost) {
        lost = false
        return { kind: 'unknown' }
      }
      sync()
      stopHere()
      return { kind: 'done' }
    },
  }
  const services = createDrbServices({
    store: watched,
    kinds: kindsOf({ workspace: directoryKind() }),
    ports: () => ({
      consumers,
      subscriptions: undefined,
      handoffs: undefined,
      schedules: undefined,
      programCalls: undefined,
    }),
    clock: { now: () => '2026-12-24T09:00:00.000Z' as Instant },
    mint: () => `drb_${String((minted += 1)).padStart(8, '0')}` as DrbId,
    kindTimeoutMs: 1000,
  })
  const read = async () => {
    const attached = await services.attached.read(ASKER, HERE)
    if (attached.kind !== 'done') throw new Error(JSON.stringify(attached))
    return attached.value
  }
  return {
    async change(operation: AttachOperation, request: string) {
      const { seen } = await read()
      const input = { operation, request, seen }
      stops = []
      const answer = await services.attached.change(ASKER, PERSON, HERE, input)
      answered = answer.kind === 'done'
      stopHere()
      answered = false
      meanwhile = null
      lost = false
      return { stops, answered: answer.kind === 'done', input }
    },
    again: (input: AttachInput) => services.attached.change(ASKER, PERSON, HERE, input),
    /** Before the session is next asked, a person has it work elsewhere; or the answer it gives is lost. */
    next(what: Selecting | 'lost') {
      if (what === 'lost') lost = true
      else meanwhile = what
    },
    /** What a deployment does when it is started, and again while something is owed. */
    async recover() {
      const owed = await services.outbox.pending(TENANT)
      if (owed.kind !== 'read') throw new Error(owed.reason)
      for (const item of flaw === 'todo' ? [] : owed.value)
        if (item.kind === 'select') await services.outbox.settle(TENANT, item)
      await services.use.moved(ASKER, SESSION_SIDE, HERE, selectedDrb(log.selected))
      const swept = await services.close.idle(ASKER, SESSION_SIDE)
      if (swept.kind !== 'done' || swept.value.unread.length > 0)
        throw new Error(JSON.stringify(swept))
    },
    async standing() {
      const { places } = await read()
      const open = [...store.facts(TENANT).drbs.values()].filter(each => each.life.state === 'open')
      const at = selectedDrb(log.selected)
      return {
        attached: places
          .map(({ ref }) => `${ref.identity}${readsOnly(ref) ? ' (read)' : ''}`)
          .join(' '),
        limited: log.selected.kind !== 'none' || log.selected.emptied,
        dangles: at !== null && !open.some(({ id }) => id === at),
        unused: open.filter(({ id, life }) => id !== at && !('unused' in life)).length,
      }
    },
  }
}

type Step = Readonly<{
  operation: AttachOperation
  /** What comes between the two commits: nothing, a person who has the session work elsewhere, or an answer that gets lost. */
  between: 'nothing' | 'elsewhere' | 'lost'
  /** Which of its stops it goes on from; past the last it goes on without. */
  stop: number
  by: Ending
}>
const place = fc.constantFrom('/a', '/b', '/c')
const operation: fc.Arbitrary<AttachOperation> = fc.oneof(
  fc.record({
    kind: fc.constantFrom('attach' as const, 'attach' as const, 'replace' as const),
    what: fc.tuple(place, fc.boolean()).map(([path, reads]) => markReadonly(dir(path), reads)),
  }),
  fc.record({
    kind: fc.constantFrom('detach' as const, 'make-main' as const),
    what: place.map(path => dir(path)),
  }),
  fc.record({
    kind: fc.constant('set-readonly' as const),
    what: place.map(path => dir(path)),
    readonly: fc.boolean(),
  }),
)
const steps: fc.Arbitrary<readonly Step[]> = fc.array(
  fc.record({
    operation,
    between: fc.constantFrom('nothing', 'nothing', 'elsewhere', 'lost'),
    stop: fc.nat(8),
    by: fc.constantFrom('kill', 'power cut'),
  }),
  { minLength: 1, maxLength: 8 },
)
const ELSEWHERE = '/else'

type Counted = { stopped: number; answered: number }

/** Plays the steps, each going on from the disk one of its stops left, and says what is wrong on the way. */
async function played(
  given: readonly Step[],
  flaw?: Flaw,
  counted: Counted = { stopped: 0, answered: 0 },
) {
  let world = started(null, flaw)
  await world.change({ kind: 'attach', what: dir('/a') }, 'first')
  const wrong: string[] = []
  for (const [at, { operation: asked, between, stop, by }] of given.entries()) {
    const request = `${String(at)} ${asked.kind} ${asked.what.identity}, ${between}, ${by}`
    const say = (what: string) => wrong.push(`${request}: ${what}`)
    const before = await world.standing()
    if (between === 'elsewhere') world.next({ kind: 'resource', ref: dir(ELSEWHERE) })
    if (between === 'lost') world.next('lost')
    const { stops, answered, input } = await world.change(asked, String(at))
    const after = await world.standing()
    const stopped = stops[stop]
    if (stopped !== undefined) {
      world = started(stopped[by], flaw)
      counted.stopped += 1
    }
    await world.recover()
    const now = await world.standing()
    const holds = stopped === undefined ? answered : stopped.answered
    if (holds) counted.answered += 1
    if (holds && now.attached !== after.attached)
      say(`answered [${after.attached}], and [${now.attached}] is attached`)
    // A person's own change that was not on disk is not answered either, so the change may have come before it.
    const either = [before.attached, after.attached]
    if (!either.includes(now.attached) && between !== 'elsewhere')
      say(`[${now.attached}] is attached, neither [${either.join('] nor [')}]`)
    const again = await world.again(input)
    const came = before.attached !== after.attached && now.attached === after.attached
    if (again.kind !== 'done' && came && between !== 'elsewhere')
      say('it is attached, and asked again it says it is not')
    if (now.dangles) say('it selects one that is not in use')
    if (now.unused > 0) say('one is left that nobody uses, awake or listed')
    if (!now.limited) say('nothing limits what may be written')
  }
  return wrong
}

describe('one change after another of what is attached, stopped after any commit of the two storages or any answer', () => {
  it('ends with what was answered, a DRB in use or none, and nothing left over', async () => {
    const counted = { stopped: 0, answered: 0 }
    await fc.assert(
      fc.asyncProperty(steps, async given => {
        expect(await played(given, undefined, counted)).toEqual([])
      }),
      { numRuns: 1_500 },
    )
    expect(counted.stopped).toBeGreaterThan(1_000)
    expect(counted.answered).toBeGreaterThan(500)
  })

  // What each part of the way across the two storages is for.
  it.each([
    ['todo', 'one is left that nobody uses, awake or listed'],
    ['gate', 'and [/a] is attached'],
    ['key', 'asked again it says it is not'],
  ] as const)('goes wrong without the %s: %s', async (flaw, said) => {
    const found: string[] = []
    await fc.check(
      fc.asyncProperty(steps, async given => {
        found.push(...(await played(given, flaw)))
      }),
      { numRuns: 500 },
    )
    expect(found.some(each => each.endsWith(said))).toBe(true)
  })
})
