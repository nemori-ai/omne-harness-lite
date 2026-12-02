import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  deriveSubscriptions,
  feedKey,
  recipientKey,
  standingOf,
  targetKey,
  wantedKey,
  DRB_KIND,
  type Deriving,
  type Drb,
  type DrbId,
  type Feed,
  type Intent,
  type MemberId,
  type Recipient,
  type Target,
  type Tenant,
} from '../src/index.ts'
import { AT, DELETED, drb, id, inner, OPEN, RELEASED, tenantOf, workspace } from './world.ts'

const RUNS = 1500
const NAMES = ['a', 'b', 'c', 'd']
const ASLEEP = { state: 'open', sleep: 'sleeping' } as const
const RECIPIENTS: readonly Recipient[] = [
  { kind: 'session', consumer: 's1' },
  { kind: 'session', consumer: 's2' },
  { kind: 'person' },
]
const name = fc.constantFrom(...NAMES)
const life = fc.constantFrom<Drb['life']>(OPEN, OPEN, ASLEEP, RELEASED, DELETED)
const ref = fc.oneof(name.map(inner), fc.constantFrom('w1', 'w2', 'w3').map(workspace))
const tenants = fc
  .tuple(...NAMES.map(() => fc.tuple(fc.array(ref, { maxLength: 3 }), life)))
  .map(parts => tenantOf(...parts.map(([refs, how], index) => drb(NAMES[index]!, refs, how))))
const path = fc.array(fc.constantFrom(...(['m1', 'm2', 'm3'] as MemberId[])), {
  minLength: 1,
  maxLength: 3,
})
const intents = fc.array(
  fc.record({
    drb: name.map(id),
    recipient: fc.constantFrom(...RECIPIENTS),
    member: fc.option(path, { nil: null }),
    level: fc.constantFrom<Intent['level']>('weak', 'strong'),
    origin: fc.constant(null),
    at: fc.constant(AT),
  }),
  { maxLength: 5 },
)
/** A workspace is watched by its name alone, so the same workspace in two DRBs gives the same target; w3 cannot be subscribed to. */
function feedOf(tenant: Tenant) {
  return (within: DrbId, member: MemberId): Feed['feed'] | undefined => {
    const held = tenant.get(within)?.definition.members.find(each => each.id === member)
    if (held === undefined || held.ref.kind !== 'workspace') return undefined
    if (held.ref.identity === 'w3') return null
    const scope = { kind: 'subject', equals: held.ref.identity } as const
    const entries = [
      { type: 'changed', scope },
      ...(held.ref.identity === 'w2' ? [{ type: 'removed', scope }] : []),
    ]
    return { source: 'files.changes', entries }
  }
}
const worlds = fc
  .tuple(tenants, intents, fc.array(fc.tuple(fc.constantFrom(0, 1), name), { maxLength: 4 }))
  .map(([tenant, wants, away]) => {
    const unreached = new Set(away.map(([session, drbName]) => `${String(session)}/${id(drbName)}`))
    const reaches: Deriving['reaches'] = (recipient, drbId) =>
      recipient.kind === 'person' ||
      !unreached.has(`${recipient.consumer === 's1' ? '0' : '1'}/${drbId}`)
    return { intents: wants, tenant, reaches, feedOf: feedOf(tenant) }
  })

const awake = (tenant: Tenant, drbId: DrbId) => standingOf(tenant.get(drbId)) === 'awake'
const open = (tenant: Tenant, drbId: DrbId) =>
  ['awake', 'sleeping'].includes(standingOf(tenant.get(drbId)))
const levels = (derived: ReturnType<typeof deriveSubscriptions>) =>
  new Map(derived.map(each => [wantedKey(each), each.level]))

/** The targets of a whole intent, said another way: the DRB itself, then breadth first over the DRBs awake, each once. */
function wholeTargets(world: Deriving, from: DrbId): Set<string> {
  const targets = new Set<string>()
  if (!open(world.tenant, from)) return targets
  targets.add(targetKey({ kind: 'drb', drb: from }))
  const seen = new Set<DrbId>([from])
  for (let layer = [from]; layer.length > 0;) {
    const next: DrbId[] = []
    for (const at of layer) {
      if (!awake(world.tenant, at)) continue
      for (const member of world.tenant.get(at)!.definition.members) {
        if (member.ref.kind !== DRB_KIND) {
          const feed = world.feedOf(at, member.id)
          for (const entry of feed?.entries ?? [])
            targets.add(targetKey({ kind: 'member', source: feed!.source, entry }))
        } else if (!seen.has(member.ref.identity as DrbId)) {
          seen.add(member.ref.identity as DrbId)
          next.push(member.ref.identity as DrbId)
        }
      }
    }
    layer = next
  }
  return targets
}

describe('the subscriptions DRB keeps written, as a function of the intents', () => {
  it('has one subscription for one recipient and one target, at the strongest level asked, whatever the order of the intents', () => {
    const seen = new Set<string>()
    fc.assert(
      fc.property(worlds, world => {
        const derived = deriveSubscriptions(world)
        seen.add(
          JSON.stringify([
            world.intents,
            [...world.tenant.values()].map(each => [
              each.life.state,
              each.definition.members.map(m => m.ref),
            ]),
          ]),
        )
        expect(new Set(derived.map(wantedKey)).size).toBe(derived.length)
        const alone = world.intents.map(intent =>
          deriveSubscriptions({ ...world, intents: [intent] }),
        )
        const strongest = new Map<string, Intent['level']>()
        for (const each of alone.flat())
          if (strongest.get(wantedKey(each)) !== 'strong')
            strongest.set(wantedKey(each), each.level)
        expect(levels(derived)).toEqual(strongest)
        expect(
          levels(deriveSubscriptions({ ...world, intents: [...world.intents].reverse() })),
        ).toEqual(levels(derived))
      }),
      { numRuns: RUNS },
    )
    console.log(`derive-subscriptions: ${String(seen.size)} distinct worlds of ${String(RUNS)}`)
    expect(seen.size).toBeGreaterThan(RUNS / 2)
  })

  it('keeps nothing for a DRB that is released, deleted or out of reach of the recipient', () => {
    let closed = 0
    fc.assert(
      fc.property(worlds, world => {
        const gone = world.intents.filter(
          intent => !open(world.tenant, intent.drb) || !world.reaches(intent.recipient, intent.drb),
        )
        closed += gone.length > 0 ? 1 : 0
        expect(deriveSubscriptions({ ...world, intents: gone })).toEqual([])
      }),
      { numRuns: RUNS },
    )
    expect(closed).toBeGreaterThan(RUNS / 4)
  })

  it('follows a whole DRB by itself and by every member awake DRBs reach from it, and by no inner DRB again; asleep, by itself alone', () => {
    let asleep = 0
    fc.assert(
      fc.property(worlds, name, fc.constantFrom(...RECIPIENTS), (world, drbName, recipient) => {
        const intent: Intent = {
          drb: id(drbName),
          recipient,
          member: null,
          level: 'weak',
          origin: null,
          at: AT,
        }
        fc.pre(open(world.tenant, intent.drb) && world.reaches(recipient, intent.drb))
        const derived = deriveSubscriptions({ ...world, intents: [intent] })
        expect(new Set(derived.map(each => targetKey(each.target)))).toEqual(
          wholeTargets(world, intent.drb),
        )
        expect(new Set(derived.map(each => recipientKey(each.recipient)))).toEqual(
          new Set([recipientKey(recipient)]),
        )
        if (awake(world.tenant, intent.drb)) return
        asleep += 1
        expect(derived.map(each => each.target)).toEqual([{ kind: 'drb', drb: intent.drb }])
      }),
      { numRuns: RUNS },
    )
    expect(asleep).toBeGreaterThan(20)
  })

  it('follows one member by that member alone, and by nothing while a DRB on the way to it is not awake', () => {
    let leaves = 0
    fc.assert(
      fc.property(worlds, name, path, (world, drbName, steps) => {
        const intent: Intent = {
          drb: id(drbName),
          recipient: { kind: 'person' },
          member: steps,
          level: 'strong',
          origin: null,
          at: AT,
        }
        const derived = deriveSubscriptions({ ...world, intents: [intent] })
        let within = intent.drb
        for (const [index, step] of steps.entries()) {
          const member = awake(world.tenant, within)
            ? world.tenant.get(within)!.definition.members.find(each => each.id === step)
            : undefined
          if (member === undefined) {
            expect(derived).toEqual([])
            return
          }
          const last = index === steps.length - 1
          if (member.ref.kind === DRB_KIND) {
            within = member.ref.identity as DrbId
            if (!last) continue
            expect(new Set(derived.map(each => targetKey(each.target)))).toEqual(
              wholeTargets(world, within),
            )
            return
          }
          if (!last) {
            expect(derived).toEqual([])
            return
          }
          leaves += 1
          const feed = world.feedOf(within, member.id)
          expect(derived).toEqual(
            (feed?.entries ?? []).map(entry => ({
              recipient: intent.recipient,
              target: { kind: 'member', source: feed!.source, entry },
              level: 'strong',
              origin: null,
            })),
          )
        }
      }),
      { numRuns: RUNS },
    )
    // About fifty of the runs name a member that is no DRB; the floor is far below what chance gives.
    expect(leaves).toBeGreaterThan(15)
  })

  it('names a feed by the DRB and the member it was answered for', () => {
    expect(feedKey(id('a'), 'm1' as MemberId)).toBe(`${id('a')}/m1`)
    const filter = { x: { equals: '1' }, y: { in: ['2'] } }
    const one: Target = { kind: 'member', source: 'a.b', entry: { type: 't', filter } }
    const same: Target = {
      kind: 'member',
      source: 'a.b',
      entry: { type: 't', scope: { kind: 'all' }, filter: { y: filter.y, x: filter.x } },
    }
    expect(targetKey(one)).toBe(targetKey(same))
    expect(targetKey(one)).not.toBe(targetKey({ ...one, source: 'a.c' }))
    expect(targetKey(one)).not.toBe(targetKey({ ...one, entry: { type: 't' } }))
  })
})
