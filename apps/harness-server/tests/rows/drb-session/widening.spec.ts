import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, fakePorts, kindsOf, SESSION_SIDE } from '@omne-harness/drb/testing'
import {
  DRB_KIND,
  markReadonly,
  placeOf,
  readsOnly,
  type Actor,
  type AttachOperation,
  type DrbId,
  type Instant,
  type MemberId,
  type Outcome,
  type ResourceKind,
  type ResourceRef,
  type SelectedMember,
  type TenantId,
  type WriteChange,
} from '@omne-harness/drb-contract'
import { segmentsBelow, withinScope } from '@omne-harness/execution-environment-contract'
import { directoriesOf } from '../../../src/rows/drb-session/places.ts'
import { opens } from '../../../src/rows/drb-session/widening.ts'

const HERE = 'session-1'
const ASKER = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
const PERSON: Actor = { kind: 'person', principal: 'p1' }
const AGENT: Actor = { kind: 'agent', principal: 'p1', consumer: HERE }

type Facts = Readonly<{ unlimited: ReadonlySet<string>; sources: ReadonlyMap<string, string> }>
const ref = (path: string, readonly = false): ResourceRef =>
  markReadonly({ kind: 'dir', identity: path }, readonly)

/** What a directory gives when it answers: its own reach, or no limit to its writes, and a directory it keeps from being written. */
function rootsOf(facts: Facts, { identity: path }: ResourceRef) {
  const source = facts.sources.get(path)
  const scope = {
    read: path,
    ...(facts.unlimited.has(path) ? {} : { write: path }),
    ...(source === undefined ? {} : { except: { write: [{ root: source, below: 'all' }] } }),
  }
  return [{ directory: path, name: path, writable: true, scope }]
}

const kindOf = (facts: Facts, silent: ReadonlySet<string>): ResourceKind => ({
  title: 'Directory',
  directory: true,
  reference: 'a directory by its path',
  resolve: async each => ({ state: 'found', title: each.identity, describe: '' }),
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
const holds = (outer: string, inner: string) => segmentsBelow(outer, inner, 'linux') !== undefined

type Step =
  | Readonly<{ t: AttachOperation['kind']; at: string; readonly: boolean }>
  | Readonly<{ t: 'use' | 'attach-drb'; drb: number }>
  | Readonly<{ t: 'leave' }>
  | Readonly<{
      t: 'adjust'
      on: number
      at: string
      readonly: boolean
      how: 'add' | 'remove' | 'mark'
    }>
  | Readonly<{ t: 'silence'; at: string; on: boolean }>
type Members = readonly Readonly<{ at: string; readonly: boolean }>[]
type World = Readonly<{
  drbs: readonly Members[]
  unlimited: readonly string[]
  sources: readonly (readonly [string, string])[]
  steps: readonly Step[]
}>

type Guard = (change: WriteChange) => ReturnType<typeof opens>

/** Plays the steps as an agent of a session a person set up, and says of each path an agent's step newly let be written whether it named it, and whether it was ever for reading only. */
async function played({ drbs, unlimited, sources, steps }: World, guard: Guard) {
  const facts = { unlimited: new Set(unlimited), sources: new Map(sources) }
  const silent = new Set<string>()
  const store = createMemoryStore()
  const ports = fakePorts()
  for (const path of EVERY) ports.whole.add(path)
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
  ports.follow((asker, consumer, to) => services.use.moved(asker, SESSION_SIDE, consumer, to))
  const ids: DrbId[] = []
  for (const [at, members] of drbs.entries()) {
    const given = await services.manage.create(ASKER, PERSON, {
      title: `DRB ${String(at)}`,
      purpose: '',
      scope: '',
      members: members.map(each => ({
        ref: ref(each.at, each.readonly),
        role: { name: each.at, purpose: '' },
      })),
      request: `make ${String(at)}`,
    })
    if (given.kind !== 'done') throw new Error(JSON.stringify(given))
    ids.push(given.value.drb.id)
  }
  const first = ids[0]!
  await services.use.use(ASKER, PERSON, HERE, first, 'set up')

  /** What may be written if every directory answers: what one keeps back must hold when it answers again. */
  const reach = async () => {
    const now = await services.attached.read(ASKER, HERE)
    if (now.kind !== 'done') throw new Error(JSON.stringify(now))
    const { seen, places } = now.value
    const open = seen.kind === 'none' && !seen.emptied
    const members = places.map(({ ref: at }): SelectedMember => ({
      from: [],
      within: null,
      ref: at,
      role: { name: at.identity, purpose: '' },
      directory: true,
      gave: { state: 'given', roots: rootsOf(facts, at) as never },
    }))
    const { files } = directoriesOf({ members }, [])
    const reading = places.filter(each => readsOnly(each.ref)).map(each => each.ref.identity)
    return {
      seen,
      reading,
      written: new Set(EVERY.filter(path => open || withinScope(files, 'write', path, 'linux'))),
    }
  }

  const said: string[] = []
  const guarded = new Set<string>()
  const guardNow = ({ reading, written }: Awaited<ReturnType<typeof reach>>) => {
    for (const path of EVERY)
      if (!written.has(path) && reading.some(each => holds(each, path))) guarded.add(path)
  }
  let before = await reach()
  guardNow(before)
  let done = 0
  for (const [index, step] of steps.entries()) {
    const request = `step ${String(index)}`
    let named: readonly string[] = []
    let answer: Outcome<unknown> = { kind: 'unknown' }
    const change = (operation: AttachOperation) =>
      services.attached.change(ASKER, AGENT, HERE, { operation, request, seen: before.seen })
    switch (step.t) {
      case 'silence':
        if (step.on) silent.add(step.at)
        else silent.delete(step.at)
        continue
      case 'leave':
        answer = await services.use.leave(ASKER, AGENT, HERE, request)
        break
      case 'use':
      case 'attach-drb': {
        const drb = ids[step.drb % ids.length]!
        answer =
          step.t === 'use'
            ? await services.use.use(ASKER, AGENT, HERE, drb, request)
            : await change({ kind: 'attach', what: { kind: 'drb', identity: drb } })
        const held = await services.selection.of(ASKER, drb)
        if (held.kind === 'done' && held.value.state === 'usable')
          named = held.value.members.map(each => each.ref.identity)
        break
      }
      case 'adjust': {
        const drb = ids[step.on % ids.length]!
        const kept = await store.get(ASKER.tenant, drb)
        if (kept.kind !== 'read' || kept.value === null) continue
        const { members, revision } = kept.value.definition
        const place = placeOf(ref(step.at))
        const picked = members.filter(each => placeOf(each.ref) === place).map(each => each.id)
        const adding = [{ ref: ref(step.at, step.readonly), role: { name: step.at, purpose: '' } }]
        const marks = picked.map(id => ({ id, readonly: step.readonly }))
        named = step.how === 'add' ? [step.at] : []
        answer = await services.manage.adjust(ASKER, AGENT, drb, revision, {
          ...(step.how === 'add' ? { add: adding } : {}),
          ...(step.how === 'remove' ? { remove: picked } : {}),
          ...(step.how === 'mark' ? { readonly: marks } : {}),
        })
        break
      }
      case 'set-readonly':
        answer = await change({ kind: step.t, what: ref(step.at), readonly: step.readonly })
        break
      case 'attach':
      case 'replace':
        named = [step.at]
        answer = await change({ kind: step.t, what: ref(step.at, step.readonly) })
        break
      default:
        answer = await change({ kind: step.t, what: ref(step.at) })
    }
    if (answer.kind === 'done') done += 1
    const after = await reach()
    for (const path of after.written) {
      if (before.written.has(path)) continue
      const reached = named.some(each => facts.unlimited.has(each) || holds(each, path))
      if (guarded.has(path)) said.push(`${request}: ${path} was for reading only`)
      else if (!reached) said.push(`${request}: ${path} was not named`)
    }
    guardNow(after)
    before = after
  }
  return { said, done }
}

const path = fc
  .array(fc.constantFrom('a', 'b'), { minLength: 1, maxLength: 3 })
  .map(parts => `/${parts.join('/')}`)
const members = fc.array(fc.record({ at: path, readonly: fc.boolean() }), {
  minLength: 1,
  maxLength: 3,
})
const place = { at: path, readonly: fc.boolean() }
const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    t: fc.constantFrom('attach', 'detach', 'make-main', 'replace', 'set-readonly' as const),
    ...place,
  }),
  fc.record({ t: fc.constantFrom('use' as const, 'attach-drb' as const), drb: fc.nat(2) }),
  fc.record({ t: fc.constant('leave' as const) }),
  fc.record({
    t: fc.constant('adjust' as const),
    on: fc.nat(2),
    ...place,
    how: fc.constantFrom('add' as const, 'remove' as const, 'mark' as const),
  }),
  fc.record({ t: fc.constant('silence' as const), at: path, on: fc.boolean() }),
)
// What a directory that never answered keeps from being written is not known, so one that keeps something does not fall silent here.
const worlds: fc.Arbitrary<World> = fc
  .record({
    drbs: fc.array(members, { minLength: 1, maxLength: 3 }),
    unlimited: fc.array(path, { maxLength: 1 }),
    sources: fc.array(fc.tuple(path, path), { maxLength: 1 }),
    steps: fc.array(step, { minLength: 1, maxLength: 8 }),
  })
  .map(world => ({
    ...world,
    steps: world.steps.filter(
      each => each.t !== 'silence' || world.sources.every(([keeper]) => keeper !== each.at),
    ),
  }))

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
    roots: rootsOf({ unlimited: new Set(), sources: new Map() }, ref('/shop')),
  })

  it('may have held a place for reading only, so taking it out lets something be written again', () => {
    expect(opens({ before: [shop, lost], after: [shop], named: [], kept: [] })).toEqual({
      kind: 'opens',
      reason: 'where lost is cannot be told now',
    })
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

  it('would without the guard: the same steps then open what is for reading only', async () => {
    const world: World = {
      drbs: [[{ at: '/a', readonly: true }]],
      unlimited: [],
      sources: [],
      steps: [{ t: 'leave' }, { t: 'attach', at: '/a', readonly: false }],
    }
    expect((await played(world, opens)).said).toEqual([])
    const unguarded = await played(world, () => ({ kind: 'no' }))
    expect(unguarded.said).toContain('step 1: /a was for reading only')
    const forgetful = await played(world, change => opens({ ...change, kept: [] }))
    expect(forgetful.said).toContain('step 1: /a was for reading only')
  })
})
