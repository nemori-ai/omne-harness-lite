import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { placeOf, type DrbId, type MemberId } from '@omne-harness/drb-contract'
import { openOracle } from './readonly-oracle.ts'
import {
  drbRef,
  openWorld,
  ref,
  roleOf,
  SESSIONS,
  type Dir,
  type Session,
} from './readonly-world.ts'

type Drb = 0 | 1
type Agent =
  | Readonly<{ t: 'attach'; who: Session; dir: Dir; readonly: boolean }>
  | Readonly<{ t: 'detach' | 'mark' | 'unmark' | 'replace'; who: Session; dir: Dir }>
  | Readonly<{
      t: 'adjust'
      who: Session
      drb: Drb
      dir: Dir
      how: 'add' | 'add to read' | 'remove' | 'mark' | 'unmark' | 'remove and add'
    }>
  | Readonly<{ t: 'nest' | 'unnest'; who: Session }>
  | Readonly<{ t: 'use'; who: Session; drb: Drb }>
  | Readonly<{ t: 'leave'; who: Session }>
type Around =
  | Readonly<{ t: 'step'; who: Session }>
  | Readonly<{ t: 'relink' }>
  | Readonly<{ t: 'silence'; dir: Dir }>
  | Readonly<{ t: 'arrange'; at: 'same' | Dir }>
  | Readonly<{ t: 'born' }>
  | Readonly<{ t: 'delete'; drb: Drb }>
  | Readonly<{ t: 'page'; drb: Drb; dir: Dir; how: 'free' | 'remove' | 'add' }>
  | Readonly<{ t: 'page unnest' }>
/** A person looks, something else may happen, and then they do it. */
type Click = Readonly<{
  t: 'click'
  who: Session
  how: 'free' | 'remove' | 'attach' | 'let one' | 'let all' | 'elsewhere' | 'nowhere' | 'the DRB'
  dir: Dir
  late: Agent | Around | null
}>
type Step = (Agent | Around | Click) & Readonly<{ stop?: number }>

/** Plays the steps and says what is wrong after each: what a step that begins there may write, against what must hold. `stop`: the operation is stopped after that many commits, and a person does it again. */
async function played(steps: readonly Step[]): Promise<readonly string[]> {
  const world = openWorld()
  const inner = await world.make('E', [])
  const outer = await world.make('D', [ref('w'), ref('r')])
  const idOf = (drb: Drb): DrbId => (drb === 0 ? outer : inner)
  world.create('p', { kind: 'drb', drb: outer })
  const oracle = openOracle(world)
  await oracle.look()
  let planned: Readonly<{ at: 'same' | Dir; born: () => void }> | null = null
  let sharp = true

  const membersAt = async (drb: DrbId, place: string) => {
    const at = (await world.drbs()).get(drb)
    const { members = [], kept = [] } = (at?.definition ?? {}) as Readonly<{
      members?: readonly Readonly<{ id: MemberId; ref: ReturnType<typeof ref> }>[]
      kept?: readonly Readonly<{ id: MemberId; ref: ReturnType<typeof ref> }>[]
    }>
    const ids = (list: typeof members) =>
      list.filter(each => placeOf(each.ref) === place).map(each => each.id)
    return { members: ids(members), all: [...ids(members), ...ids(kept)] }
  }
  const adding = (dir: Dir, readonly = false) => [{ ref: ref(dir, readonly), role: roleOf(dir) }]

  async function acted(step: Agent | Around): Promise<void> {
    switch (step.t) {
      case 'attach':
        await world.change(step.who, 'agent', {
          kind: 'attach',
          what: ref(step.dir, step.readonly),
        })
        return
      case 'replace':
      case 'detach':
        await world.change(step.who, 'agent', { kind: step.t, what: ref(step.dir) })
        return
      case 'mark':
      case 'unmark': {
        const readonly = step.t === 'mark'
        await world.change(step.who, 'agent', {
          kind: 'set-readonly',
          what: ref(step.dir),
          readonly,
        })
        return
      }
      case 'adjust': {
        const drb = idOf(step.drb)
        const { members } = await membersAt(drb, placeOf(ref(step.dir)))
        const marks = members.map(id => ({ id, readonly: step.how === 'mark' }))
        await world.adjust(step.who, drb, {
          ...(step.how.startsWith('add') ? { add: adding(step.dir, step.how !== 'add') } : {}),
          ...(step.how === 'remove and add' ? { add: adding(step.dir) } : {}),
          ...(step.how.startsWith('remove') ? { remove: members } : {}),
          ...(step.how.endsWith('mark') ? { readonly: marks } : {}),
        })
        return
      }
      case 'nest':
        await world.adjust(step.who, outer, { add: [{ ref: drbRef(inner), role: roleOf('E') }] })
        return
      case 'unnest': {
        const { members } = await membersAt(outer, placeOf(drbRef(inner)))
        await world.adjust(step.who, outer, { remove: members })
        return
      }
      case 'use':
        await world.use(step.who, idOf(step.drb))
        return
      case 'leave':
        await world.leave(step.who)
        return
      case 'step':
        if (typeof (await world.block(step.who)) === 'string') return
        await world.step(step.who)
        oracle.stepped(step.who)
        return
      case 'relink':
        world.facts.linked = !world.facts.linked
        sharp = false
        return
      case 'silence': {
        const at = ref(step.dir).identity
        if (!world.facts.silent.delete(at)) world.facts.silent.add(at)
        sharp = false
        return
      }
      case 'arrange': {
        if (world.has('c')) return
        const at = world.selected('p')
        const carried = await world.carried('p')
        const born = oracle.arranged('p', 'c')
        const to = step.at === 'same' ? at : ({ kind: 'resource', ref: ref(step.at) } as const)
        planned = {
          at: step.at,
          born() {
            if (to.kind === 'none') world.create('c', { kind: 'emptied' }, carried)
            else world.create('c', to, carried)
            born()
          },
        }
        return
      }
      case 'born':
        if (planned === null || world.has('c')) return
        planned.born()
        return
      case 'delete':
        await world.remove(idOf(step.drb))
        return
      case 'page': {
        const drb = idOf(step.drb)
        const place = placeOf(ref(step.dir))
        const { members, all } = await membersAt(drb, place)
        const before = (await world.drbs()).get(drb)?.definition.revision
        if (step.how === 'add') {
          const has = members.length > 0
          await world.adjust(
            'person',
            drb,
            has
              ? { readonly: members.map(id => ({ id, readonly: false })) }
              : { add: adding(step.dir) },
          )
        } else if (step.how === 'remove') await world.adjust('person', drb, { remove: all })
        else
          await world.adjust('person', drb, {
            readonly: all.map(id => ({ id, readonly: false })),
          })
        const after = (await world.drbs()).get(drb)?.definition.revision
        if (after !== before && all.length + (step.how === 'add' ? 1 : 0) > 0)
          oracle.changedBy(drb, place, ref(step.dir).identity, step.how !== 'remove')
        return
      }
      case 'page unnest': {
        const { all } = await membersAt(outer, placeOf(drbRef(inner)))
        if (all.length === 0) return
        const done = await world.adjust('person', outer, { remove: all })
        if (done.kind === 'done') oracle.unnested(outer, inner)
        return
      }
    }
  }

  async function clicked({ who, how, dir, late, stop }: Click & Readonly<{ stop?: number }>) {
    if (!world.has(who)) return
    const at = ref(dir)
    const act = async (again: boolean): Promise<void> => {
      const looked = await world.look(who)
      const seen = oracle.seen(who)
      if (!again && late !== null && !('who' in late && !world.has(late.who))) {
        await acted(late)
        await oracle.look()
      }
      const before = await world.drbs()
      const from = world.selected(who)
      const run = async () => {
        switch (how) {
          case 'free':
            return world.change(
              who,
              'person',
              { kind: 'set-readonly', what: at, readonly: false },
              looked,
            )
          case 'remove':
            return world.change(who, 'person', { kind: 'detach', what: at }, looked)
          case 'attach':
            return world.change(who, 'person', { kind: 'attach', what: at }, looked)
          case 'let one':
          case 'let all': {
            if (from.kind === 'none') return { kind: 'changed' }
            return {
              kind: await world.reselect(who, from, {
                ...looked,
                marks: how === 'let one' ? looked.marks.slice(0, 1) : looked.marks,
              }),
            }
          }
          case 'elsewhere':
            return { kind: await world.reselect(who, { kind: 'resource', ref: at }, looked) }
          case 'nowhere':
            return { kind: await world.reselect(who, { kind: 'none' }, looked) }
          case 'the DRB':
            return { kind: await world.reselect(who, { kind: 'drb', drb: outer }, looked) }
        }
      }
      const answer = await world.stopAfter(again ? Number.POSITIVE_INFINITY : (stop ?? 99), run)
      const sure = answer?.kind === 'done'
      const stays =
        how === 'let all' || (how === 'the DRB' && from.kind === 'drb' && from.drb === outer)
      const whole = stays || how === 'elsewhere' || how === 'nowhere' || how === 'the DRB'
      if (how === 'let one') {
        // Which one the client shows first is its own: what it let go of is not told apart here.
        oracle.let(who, seen, null, false, { stays: true })
        sharp = false
      } else if (answer === null || sure)
        oracle.let(who, seen, whole ? null : at.identity, sure, {
          takes: how === 'remove',
          stays,
        })
      const drb = from.kind === 'drb' ? from.drb : null
      if (drb !== null && (how === 'free' || how === 'remove' || how === 'attach')) {
        const now = (await world.drbs()).get(drb)?.definition.revision
        if (now !== before.get(drb)?.definition.revision)
          oracle.changedBy(drb, placeOf(at), at.identity, how !== 'remove')
      }
      if (answer === null) {
        await world.settle()
        await oracle.look()
        return act(true)
      }
    }
    await act(false)
  }

  const said: string[] = []
  for (const [index, step] of steps.entries()) {
    if ('who' in step && !world.has(step.who)) continue
    if (step.t === 'click') await clicked(step)
    else if (step.t === 'page' || step.t === 'page unnest' || step.stop === undefined)
      await acted(step)
    else if (
      (await world.stopAfter(step.stop, async () => acted(step).then(() => true))) === null
    ) {
      await world.settle()
    }
    await oracle.look()
    for (const session of SESSIONS)
      if (world.has(session) && typeof (await world.block(session)) !== 'string')
        for (const wrong of await oracle.wrong(session, sharp))
          said.push(`${String(index)} ${JSON.stringify(step)}: ${wrong}`)
    if (said.length > 0) break
  }

  return said
}

const who = fc.constantFrom<Session[]>('p', 'p', 'c')
const dir = fc.constantFrom<Dir[]>('r', 'r', 'r', 's', 's', 'z', 'w', 'copy')
const drb = fc.constantFrom<Drb[]>(0, 1)
const agent: fc.Arbitrary<Agent> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({ t: fc.constant('attach' as const), who, dir, readonly: fc.boolean() }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constantFrom('detach' as const, 'mark' as const, 'unmark' as const, 'replace' as const),
      who,
      dir,
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constant('adjust' as const),
      who,
      drb,
      dir,
      how: fc.constantFrom(
        'add' as const,
        'add to read' as const,
        'remove' as const,
        'mark' as const,
        'unmark' as const,
        'remove and add' as const,
      ),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ t: fc.constantFrom('nest' as const, 'unnest' as const), who }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('use' as const), who, drb }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('leave' as const), who }) },
)
const around: fc.Arbitrary<Around> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ t: fc.constant('step' as const), who }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('relink' as const) }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('silence' as const), dir }) },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('arrange' as const),
      at: fc.constantFrom<('same' | Dir)[]>('same', 'same', 'r', 'w'),
    }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('born' as const) }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('delete' as const), drb }) },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant('page' as const),
      drb,
      dir,
      how: fc.constantFrom('free' as const, 'remove' as const, 'add' as const),
    }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('page unnest' as const) }) },
)
const click: fc.Arbitrary<Click> = fc.record({
  t: fc.constant('click' as const),
  who,
  how: fc.constantFrom<Click['how'][]>(
    'free',
    'free',
    'free',
    'remove',
    'attach',
    'let one',
    'let all',
    'elsewhere',
    'nowhere',
    'the DRB',
  ),
  dir,
  late: fc.oneof(
    { weight: 3, arbitrary: fc.constant(null) },
    { weight: 1, arbitrary: agent },
    { weight: 1, arbitrary: around },
  ),
})
const stop = fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined, freq: 3 })
const step = fc
  .tuple(
    fc.oneof(
      { weight: 5, arbitrary: agent },
      { weight: 4, arbitrary: around },
      { weight: 3, arbitrary: click },
    ),
    stop,
  )
  .map(([what, at]): Step => (at === undefined ? what : { ...what, stop: at }))

const RUNS = Number(process.env['READONLY_RUNS'] ?? 2_000)

describe('what two sessions may write, whatever is done one thing after another and wherever it is stopped', () => {
  it('takes along nothing that was marked in a DRB after the step that followed its leaving', async () => {
    const steps: readonly Step[] = [
      { t: 'click', who: 'p', how: 'elsewhere', dir: 'r', late: null },
      { t: 'step', who: 'p' },
      { t: 'adjust', who: 'p', drb: 0, dir: 'r', how: 'mark' },
    ]
    expect(await played(steps)).toEqual([])
    const [left, , marked] = steps as [Step, Step, Step]
    expect(await played([left, marked])).toEqual([])
  })

  it('is never in a place for reading only, never more than was named, and never less than a person let go of', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 12 }), async steps => {
        expect(await played(steps)).toEqual([])
      }),
      { numRuns: RUNS },
    )
  }, 300_000)
})
