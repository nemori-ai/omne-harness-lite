import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, fakePorts, kindsOf, SESSION_SIDE } from '@omne-harness/drb/testing'
import {
  DRB_KIND,
  markReadonly,
  placeOf,
  type Actor,
  type Attached,
  type AttachOperation,
  type DrbId,
  type Instant,
  type MemberId,
  type Outcome,
  type ResourceKind,
  type ResourceRef,
  type SelectedMember,
  type TenantId,
  type Way,
  type WriteChange,
} from '@omne-harness/drb-contract'
import { segmentsBelow, withinScope } from '@omne-harness/execution-environment-contract'
import { directoriesOf } from '../../../src/rows/drb-session/places.ts'
import { opens } from '../../../src/rows/drb-session/widening.ts'

const HERE = 'session-1'
const THERE = 'session-2'
const ASKER = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
const PERSON: Actor = { kind: 'person', principal: 'p1' }

/** `links`: a directory that leads to another one. */
type Facts = Readonly<{
  unlimited: ReadonlySet<string>
  sources: ReadonlyMap<string, string>
  links: ReadonlyMap<string, string>
}>
const PLAIN: Facts = { unlimited: new Set(), sources: new Map(), links: new Map() }
const ref = (path: string, readonly = false): ResourceRef =>
  markReadonly({ kind: 'dir', identity: path }, readonly)
const realOf = ({ links }: Facts, path: string): string => links.get(path) ?? path

/** What a directory gives when it answers: its own reach, or no limit to its writes, and a directory it keeps from being written. */
function rootsOf(facts: Facts, { identity: path }: ResourceRef) {
  const at = realOf(facts, path)
  const source = facts.sources.get(path)
  const scope = {
    read: at,
    ...(facts.unlimited.has(path) ? {} : { write: at }),
    ...(source === undefined ? {} : { except: { write: [{ root: source, below: 'all' }] } }),
  }
  return [{ directory: at, name: path, writable: true, scope }]
}

const kindOf = (facts: Facts, silent: ReadonlySet<string>): ResourceKind => ({
  title: 'Directory',
  directory: true,
  reference: 'a directory by its path',
  resolve: async each => ({
    state: 'found',
    title: each.identity,
    describe: '',
    ...(facts.sources.has(each.identity) ? { bars: true } : {}),
  }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  async contributes(each) {
    if (silent.has(each.identity)) throw new Error('away')
    return { roots: rootsOf(facts, each), layer: [] }
  },
  settle: async () => ({ state: 'done' }),
})

/** Every path three deep over two names, and one beside them all. */
const PATHS = ['', '/a', '/b'].flatMap(one =>
  ['', '/a', '/b'].flatMap(two => ['', '/a', '/b'].map(three => `${one}${two}${three}`)),
)
const EVERY = [...new Set(PATHS.filter(path => path !== '' && !path.includes('//'))), '/else']
const LINK = '/link'
const holds = (outer: string, inner: string) => segmentsBelow(outer, inner, 'linux') !== undefined

type Session = typeof HERE | typeof THERE
type Agents = Readonly<{ who: Session }> &
  (
    | Readonly<{ t: AttachOperation['kind']; at: string; readonly: boolean; way: Way }>
    | Readonly<{ t: 'use' | 'attach-drb'; drb: number; way: Way }>
    | Readonly<{ t: 'leave' }>
    | Readonly<{
        t: 'adjust'
        on: number
        /** How far the revision it gives is ahead of the one there. */
        ahead: number
        at: string
        readonly: boolean
        how: 'add' | 'remove' | 'mark'
      }>
    | Readonly<{ t: 'adjust-here'; at: string; readonly: boolean; how: 'add' | 'remove' | 'mark' }>
    | Readonly<{ t: 'make'; at: string; readonly: boolean; from: number | null }>
  )
type Step =
  | Agents
  | Readonly<{ t: 'both'; steps: readonly [Agents, Agents] }>
  | Readonly<{ t: 'silence'; at: string; on: boolean }>
  | Readonly<{ t: 'person-closes'; drb: number; how: 'release' | 'delete' }>
  | Readonly<{ t: 'person-selects'; who: Session; at: string | number }>
type Member = Readonly<{ at: string | number; readonly: boolean }>
type World = Readonly<{
  /** Each holds directories, and those before it. */
  drbs: readonly (readonly Member[])[]
  unlimited: readonly string[]
  sources: readonly (readonly [string, string])[]
  link: string
  steps: readonly Step[]
}>

type Guard = (change: WriteChange) => ReturnType<typeof opens>

/** Plays the steps as the agents of two sessions a person set up, and says of each path an agent's step newly let either write whether it named it, and whether it was ever for reading only there. */
async function played({ drbs, unlimited, sources, link, steps }: World, guard: Guard) {
  const facts: Facts = {
    unlimited: new Set(unlimited),
    sources: new Map(sources),
    links: new Map([[LINK, link]]),
  }
  const silent = new Set<string>()
  const store = createMemoryStore()
  const ports = fakePorts()
  for (const path of [...EVERY, LINK]) ports.whole.add(path)
  let made = 0
  let minute = 0
  const services = createDrbServices({
    store,
    kinds: kindsOf({ dir: kindOf(facts, silent) }),
    ports: () => ({
      ...ports.ports(),
      consumers: { ...ports.ports().consumers!, opens: guard },
    }),
    clock: {
      now: () => new Date(Date.UTC(2026, 11, 24) + (minute += 1) * 60_000).toISOString() as Instant,
    },
    mint: () => `drb_${String((made += 1)).padStart(8, '0')}` as DrbId,
    kindTimeoutMs: 200,
  })
  const told = (consumer: string, to: DrbId | null) =>
    services.use.moved(ASKER, SESSION_SIDE, consumer, to)
  ports.follow((_asker, consumer, to) => told(consumer, to))
  const ids: DrbId[] = []
  for (const [at, members] of drbs.entries()) {
    const refs = members.flatMap(({ at: each, readonly }) => {
      if (typeof each === 'string') return [ref(each, readonly)]
      return at === 0 ? [] : [{ kind: DRB_KIND, identity: ids[each % at]! }]
    })
    const given = await services.manage.create(ASKER, PERSON, {
      title: `DRB ${String(at)}`,
      purpose: '',
      scope: '',
      members: refs.map(each => ({ ref: each, role: { name: each.identity, purpose: '' } })),
      request: `make ${String(at)}`,
    })
    if (given.kind !== 'done') throw new Error(JSON.stringify(given))
    ids.push(given.value.drb.id)
  }
  await services.use.use(ASKER, PERSON, HERE, ids[0]!, 'set up')
  await services.use.use(ASKER, PERSON, THERE, ids.at(-1)!, 'set up there')

  /** What may be written if every directory answers: what one keeps back must hold when it answers again. */
  const reach = async (who: Session) => {
    const now = await services.attached.read(ASKER, who)
    if (now.kind !== 'done') throw new Error(JSON.stringify(now))
    const { seen, places } = now.value
    const open = seen.kind === 'none' && !seen.emptied
    const gone = places.some(each => each.ref.kind === DRB_KIND)
    const members = places.map(({ ref: at, gave, readonly }): SelectedMember => ({
      from: [],
      within: null,
      ref: markReadonly(at, readonly),
      role: { name: at.identity, purpose: '' },
      directory: true,
      gave:
        gave.state === 'unavailable' && !readonly
          ? gave
          : { state: 'given', roots: rootsOf(facts, at) as never },
    }))
    const { files } = directoriesOf({ members }, [])
    const reading = places
      .filter(each => each.readonly)
      .map(each => realOf(facts, each.ref.identity))
    const lets = (path: string) => open || (!gone && withinScope(files, 'write', path, 'linux'))
    return { seen, reading, written: new Set(EVERY.filter(lets)) }
  }

  const said: string[] = []
  const guarded = { [HERE]: new Set<string>(), [THERE]: new Set<string>() }
  type Reach = Awaited<ReturnType<typeof reach>>
  const guardNow = (who: Session, { reading, written }: Reach) => {
    for (const path of EVERY)
      if (!written.has(path) && reading.some(each => holds(each, path))) guarded[who].add(path)
  }
  const both = async () => ({ [HERE]: await reach(HERE), [THERE]: await reach(THERE) })
  let before = await both()
  guardNow(HERE, before[HERE])
  guardNow(THERE, before[THERE])
  let done = 0

  const membersOf = async (drb: DrbId) => {
    const held = await services.selection.of(ASKER, drb)
    return held.kind === 'done' && held.value.state === 'usable'
      ? held.value.members.map(each => each.ref.identity)
      : []
  }
  /** What one agent does, and what it names in doing so. */
  async function acted(step: Agents, request: string): Promise<readonly string[]> {
    const { who } = step
    const by: Actor = { kind: 'agent', principal: 'p1', consumer: who }
    const count = (answer: Outcome<unknown>) => {
      if (answer.kind === 'done') done += 1
    }
    const change = async (operation: AttachOperation, way: Way) =>
      count(
        await services.attached.change(ASKER, by, who, {
          operation,
          request,
          seen: before[who].seen,
          way,
        }),
      )
    switch (step.t) {
      case 'leave':
        count(await services.use.leave(ASKER, by, who, request))
        return []
      case 'use':
      case 'attach-drb': {
        const drb = ids[step.drb % ids.length]!
        const named = await membersOf(drb)
        if (step.t === 'use') count(await services.use.use(ASKER, by, who, drb, request))
        else await change({ kind: 'attach', what: { kind: DRB_KIND, identity: drb } }, step.way)
        return [...named, ...(await membersOf(drb))]
      }
      case 'adjust': {
        const drb = ids[step.on % ids.length]!
        const kept = await store.get(ASKER.tenant, drb)
        if (kept.kind !== 'read' || kept.value === null) return []
        const { members, revision } = kept.value.definition
        const place = placeOf(ref(step.at))
        const picked = members.filter(each => placeOf(each.ref) === place).map(each => each.id)
        const adding = [{ ref: ref(step.at, step.readonly), role: { name: step.at, purpose: '' } }]
        const marks = picked.map(id => ({ id, readonly: step.readonly }))
        count(
          await services.manage.adjust(ASKER, by, drb, revision + step.ahead, {
            ...(step.how === 'add' ? { add: adding } : {}),
            ...(step.how === 'remove' ? { remove: picked } : {}),
            ...(step.how === 'mark' ? { readonly: marks } : {}),
          }),
        )
        return step.how === 'add' ? [step.at] : []
      }
      case 'adjust-here': {
        const { at, readonly, how } = step
        const names = (await services.attached.read(ASKER, who)) as { value: Attached }
        const place = placeOf(ref(at))
        const id = names.value.places.find(each => placeOf(each.ref) === place)?.role.name ?? at
        const input = {
          add: { add: [{ ref: ref(at, readonly), role: { name: at, purpose: '' } }] },
          remove: { remove: [id] },
          mark: { readonly: [{ id, readonly }] },
        }[how]
        count(await services.attached.adjust(ASKER, by, who, { change: input, request }))
        return how === 'add' ? [at] : []
      }
      case 'make': {
        const { at, readonly } = step
        const from = step.from === null ? null : ids[step.from % ids.length]!
        const kept = from === null ? null : await store.get(ASKER.tenant, from)
        const members = kept?.kind === 'read' ? (kept.value?.definition.members ?? []) : []
        const keep = members.map(({ id }) => ({ member: id }))
        const named: string[] = []
        for (const { ref: each } of members)
          named.push(
            each.identity,
            ...(each.kind === DRB_KIND ? await membersOf(each.identity as DrbId) : []),
          )
        const add = [{ ref: ref(at, readonly), role: { name: at, purpose: '' } }]
        const input = { purpose: '', scope: '', add, request }
        const derive = from === null ? {} : { derive: { from, keep, reference: false } }
        count(await services.attached.make(ASKER, by, who, { ...input, ...derive }))
        return [at, ...named]
      }
      case 'set-readonly':
        await change({ kind: step.t, what: ref(step.at), readonly: step.readonly }, step.way)
        return []
      case 'attach':
      case 'replace':
        await change({ kind: step.t, what: ref(step.at, step.readonly) }, step.way)
        return [step.at]
      default:
        await change({ kind: step.t, what: ref(step.at) }, step.way)
        return []
    }
  }

  async function person(step: Extract<Step, { t: 'person-closes' | 'person-selects' }>) {
    if (step.t === 'person-closes') {
      const drb = ids[step.drb % ids.length]!
      const impact = await services.close.impact(ASKER, drb, step.how)
      if (impact.kind === 'done')
        await services.close[step.how](ASKER, PERSON, drb, impact.value.basis)
      return
    }
    const { who, at } = step
    const drb = typeof at === 'number' ? ids[at % ids.length]! : null
    const kept = drb === null ? null : await store.get(ASKER.tenant, drb)
    if (kept?.kind === 'read' && kept.value?.life.state !== 'open') return
    ports.selected.set(who, drb)
    if (typeof at === 'string') ports.resources.set(who, ref(at))
    else ports.resources.delete(who)
    await told(who, drb)
  }

  for (const [index, step] of steps.entries()) {
    const request = `step ${String(index)}`
    if (step.t === 'silence') {
      if (step.on) silent.add(step.at)
      else silent.delete(step.at)
      continue
    }
    const byPerson = step.t === 'person-closes' || step.t === 'person-selects'
    let named: readonly string[] = []
    if (byPerson) await person(step)
    else if (step.t === 'both') {
      const [one, two] = step.steps
      const pair = [acted(one, `${request} one`), acted(two, `${request} two`)]
      named = (await Promise.all(pair)).flat()
    } else named = await acted(step, request)
    const after = await both()
    for (const who of [HERE, THERE] as const) {
      for (const path of after[who].written) {
        if (before[who].written.has(path)) continue
        if (byPerson) {
          guarded[who].delete(path)
          continue
        }
        const reached = named.some(
          each => facts.unlimited.has(each) || holds(realOf(facts, each), path),
        )
        if (guarded[who].has(path)) said.push(`${request}: ${path} was for reading only in ${who}`)
        else if (!reached) said.push(`${request}: ${path} was not named, in ${who}`)
      }
      guardNow(who, after[who])
    }
    before = after
  }
  return { said, done }
}

const path = fc.oneof(
  {
    weight: 7,
    arbitrary: fc
      .array(fc.constantFrom('a', 'b'), { minLength: 1, maxLength: 3 })
      .map(parts => `/${parts.join('/')}`),
  },
  { weight: 1, arbitrary: fc.constant(LINK) },
)
const directory = path.filter(each => each !== LINK)
const members = fc.array(
  fc.record({
    at: fc.oneof({ weight: 5, arbitrary: path }, { weight: 1, arbitrary: fc.nat(2) }),
    readonly: fc.boolean(),
  }),
  { minLength: 1, maxLength: 3 },
)
const who = fc.constantFrom<Session[]>(HERE, HERE, THERE)
const way = fc.constantFrom<Way[]>('together', 'copy')
const place = { at: path, readonly: fc.boolean() }
const agents: fc.Arbitrary<Agents> = fc.oneof(
  fc.record({
    t: fc.constantFrom('attach', 'detach', 'make-main', 'replace', 'set-readonly' as const),
    who,
    way,
    ...place,
  }),
  fc.record({
    t: fc.constantFrom('use' as const, 'attach-drb' as const),
    who,
    way,
    drb: fc.nat(2),
  }),
  fc.record({ t: fc.constant('leave' as const), who }),
  fc.record({
    t: fc.constant('adjust' as const),
    who,
    on: fc.nat(2),
    ahead: fc.constantFrom(0, 0, 0, 1),
    ...place,
    how: fc.constantFrom('add' as const, 'remove' as const, 'mark' as const),
  }),
  fc.record({
    t: fc.constant('adjust-here' as const),
    who,
    ...place,
    how: fc.constantFrom('add' as const, 'remove' as const, 'mark' as const),
  }),
  fc.record({
    t: fc.constant('make' as const),
    who,
    ...place,
    from: fc.option(fc.nat(2), { nil: null }),
  }),
)
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 6, arbitrary: agents },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant('both' as const), steps: fc.tuple(agents, agents) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant('silence' as const), at: path, on: fc.boolean() }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant('person-closes' as const),
      drb: fc.nat(2),
      how: fc.constantFrom('release' as const, 'delete' as const),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant('person-selects' as const),
      who,
      at: fc.oneof(path, fc.nat(2)),
    }),
  },
)
const worlds: fc.Arbitrary<World> = fc.record({
  drbs: fc.array(members, { minLength: 1, maxLength: 3 }),
  unlimited: fc.array(directory, { maxLength: 1 }),
  sources: fc.array(fc.tuple(directory, directory), { maxLength: 1 }),
  link: directory,
  steps: fc.array(step, { minLength: 1, maxLength: 8 }),
})

describe('a DRB that is gone, held in the one that is attached', () => {
  const held = (name: string, ref: ResourceRef, gave: SelectedMember['gave']): SelectedMember => ({
    from: [name as MemberId],
    within: 'drb_00000001' as DrbId,
    ref,
    role: { name, purpose: '' },
    directory: true,
    gave,
  })
  const lost = held(
    'lost',
    { kind: DRB_KIND, identity: 'drb_00000002' },
    { state: 'unread', reason: 'it is gone' },
  )
  const shop = held('shop', ref('/shop'), {
    state: 'given',
    roots: rootsOf(PLAIN, ref('/shop')),
  })

  it('may have held a place for reading only, so taking it out lets something be written again', () => {
    const reason = 'lost is gone, and what it kept from being written cannot be told'
    for (const [before, after] of [
      [[shop, lost], [shop]],
      [[shop, lost], []],
      [[lost], []],
    ])
      expect(opens({ before: before!, after: after!, named: [], kept: [] })).toEqual({
        kind: 'opens',
        reason,
      })
    expect(opens({ before: [shop, lost], after: [lost], named: [], kept: [] }).kind).toBe('no')
  })
})

describe('an agent, whatever it does one thing after another to what is attached', () => {
  it('never lets a file be written that could not be, but in what it names, and nothing that was for reading only', async () => {
    let done = 0
    await fc.assert(
      fc.asyncProperty(worlds, async world => {
        const result = await played(world, opens)
        done += result.done
        expect(result.said).toEqual([])
      }),
      { numRuns: 3_000 },
    )
    expect(done).toBeGreaterThan(3_000)
  }, 120_000)

  const alone: Omit<World, 'drbs' | 'steps'> = { unlimited: [], sources: [], link: '/b' }
  const agent = { who: HERE, way: 'together' } as const
  const again = { t: 'attach', at: '/a', readonly: false, ...agent } as const

  it('would without the guard: the same steps then open what is for reading only', async () => {
    const world: World = {
      ...alone,
      drbs: [[{ at: '/a', readonly: true }]],
      steps: [{ t: 'leave', who: HERE }, again],
    }
    expect((await played(world, opens)).said).toEqual([])
    const unguarded = await played(world, () => ({ kind: 'no' }))
    expect(unguarded.said).toContain('step 1: /a was for reading only in session-1')
    const forgetful = await played(world, change => opens({ ...change, kept: [] }))
    expect(forgetful.said).toContain('step 1: /a was for reading only in session-1')
  })

  const READING = [{ at: '/a', readonly: true }] as const
  const SHARED = [{ at: '/a', readonly: true } as const, { at: '/b/b', readonly: false } as const]
  it.each<[string, Omit<World, keyof typeof alone> & Partial<World>]>([
    [
      'another session holds the shared DRB in one that writes around it',
      {
        drbs: [
          SHARED,
          [{ at: '/a/a', readonly: false }],
          [
            { at: '/a', readonly: false },
            { at: 0, readonly: false },
          ],
        ],
        steps: [{ t: 'detach', at: '/a', readonly: false, ...agent }],
      },
    ],
    [
      'it comes back by another name of the same directory',
      {
        drbs: [READING],
        link: '/a',
        steps: [
          { t: 'leave', who: HERE },
          { ...again, at: LINK },
        ],
      },
    ],
    [
      'a person releases the DRB it was in',
      {
        drbs: [READING],
        steps: [{ t: 'person-closes', drb: 0, how: 'release' }, again],
      },
    ],
    [
      'a person deletes the DRB it was in, and that one is left',
      {
        drbs: [READING],
        steps: [{ t: 'person-closes', drb: 0, how: 'delete' }, { t: 'leave', who: HERE }, again],
      },
    ],
    [
      'a person deletes a DRB inside the one attached, and that one is left',
      {
        drbs: [[{ at: '/b', readonly: false }], READING, [{ at: 1, readonly: false }]],
        steps: [
          { t: 'person-selects', who: HERE, at: 2 },
          { t: 'person-closes', drb: 1, how: 'delete' },
          { t: 'leave', who: HERE },
          again,
        ],
      },
    ],
    [
      'the mark is taken off at the revision another change made at the same time comes to',
      {
        drbs: [READING],
        steps: [
          {
            t: 'both',
            steps: [
              { t: 'adjust', who: HERE, on: 0, ahead: 0, at: '/b', readonly: false, how: 'remove' },
              { t: 'adjust', who: HERE, on: 0, ahead: 1, at: '/a', readonly: false, how: 'mark' },
            ],
          },
        ],
      },
    ],
    [
      'the DRB it takes gets that place to write at the same time',
      {
        drbs: [READING, [{ at: '/b', readonly: false }]],
        steps: [
          {
            t: 'both',
            steps: [
              { t: 'use', drb: 1, ...agent },
              { t: 'adjust', who: HERE, on: 1, ahead: 0, at: '/a', readonly: false, how: 'add' },
            ],
          },
        ],
      },
    ],
  ])('keeps what is for reading only when %s', async (_when, world) => {
    expect((await played({ ...alone, ...world }, opens)).said).toEqual([])
  })

  it('attaches again to be written what a person let it write since, however the person did', async () => {
    const world: World = {
      ...alone,
      drbs: [READING],
      steps: [
        { t: 'leave', who: HERE },
        { t: 'person-selects', who: HERE, at: '/a' },
        { t: 'replace', at: '/b', readonly: false, ...agent },
        { t: 'replace', at: '/a', readonly: false, ...agent },
      ],
    }
    expect(await played(world, opens)).toEqual({ said: [], done: 3 })
  })
})
