import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  bindDirectoryPath,
  canonicalImpact,
  decideAdjust,
  decideClose,
  decideRequest,
  deriveSelection,
  leavesOf,
  pathBetween,
  pruneSubscriptions,
  reach,
  DRB_KIND,
  type Drb,
  type DrbId,
  type MemberId,
  type Requested,
  type ResourceRef,
  type Tenant,
} from '../src/index.ts'
import {
  asset,
  AT,
  contributionOf,
  DELETED,
  drb,
  id,
  inner,
  OPEN,
  RELEASED,
  ROLE,
  tenantOf,
  workspace,
} from './world.ts'

const RUNS = 800
const NAMES = ['a', 'b', 'c', 'd', 'e']
const name = fc.constantFrom(...NAMES)

type Op =
  | Readonly<{ t: 'add-drb'; at: string; target: string }>
  | Readonly<{ t: 'add-ws'; at: string; ws: string }>
  | Readonly<{ t: 'add-asset'; at: string; asset: string; as: 'capability' | 'object' }>
  | Readonly<{ t: 'remove'; at: string; pick: number }>
  | Readonly<{ t: 'move'; at: string; pick: number; to: number }>
  | Readonly<{ t: 'release' | 'delete' | 'stale'; at: string }>

const op: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({ t: fc.constant('add-drb' as const), at: name, target: name }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant('add-ws' as const),
      at: name,
      ws: fc.constantFrom('w0', 'w1', 'w2'),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('add-asset' as const),
      at: name,
      asset: fc.constantFrom('a0', 'a1'),
      as: fc.constantFrom('capability' as const, 'object' as const),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ t: fc.constant('remove' as const), at: name, pick: fc.nat(6) }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant('move' as const),
      at: name,
      pick: fc.nat(6),
      to: fc.nat(6),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constantFrom('release' as const, 'delete' as const, 'stale' as const),
      at: name,
    }),
  },
)

function acyclic(tenant: Tenant): boolean {
  for (const each of tenant.values()) {
    if (each.life.state === 'deleted') continue
    for (const member of each.definition.members) {
      if (member.ref.kind !== DRB_KIND) continue
      const to = member.ref.identity as DrbId
      if (to === each.id || pathBetween(tenant, to, each.id) !== null) return false
    }
  }
  return true
}

const NOBODY = 'm999999' as MemberId
function changeOf(o: Op, at: Drb) {
  const { members } = at.definition
  const picked = (pick: number) => members[pick % members.length]?.id ?? NOBODY
  if (o.t === 'add-drb') return { add: [{ ref: inner(o.target), role: ROLE }] }
  if (o.t === 'add-ws') return { add: [{ ref: workspace(o.ws), role: ROLE }] }
  if (o.t === 'add-asset') return { add: [{ ref: asset(o.asset, o.as), role: ROLE }] }
  if (o.t === 'remove') return { remove: [picked(o.pick)] }
  if (o.t === 'move') return { move: [{ id: picked(o.pick), to: o.to }] }
  return {}
}

/** Applies the operations to five empty DRBs and checks after each what an adjustment must keep. */
function run(ops: readonly Op[], outcomes: Set<string> = new Set()): Map<DrbId, Drb> {
  const tenant = tenantOf(...NAMES.map(each => drb(each)))
  const issued = new Map<DrbId, Set<string>>()
  for (const o of ops) {
    const at = tenant.get(id(o.at))!
    if (o.t === 'release') {
      if (at.life.state === 'open') tenant.set(at.id, { ...at, life: RELEASED })
      continue
    }
    if (o.t === 'delete') {
      tenant.set(at.id, { ...at, life: DELETED })
      continue
    }
    const expected = at.definition.revision - (o.t === 'stale' ? 1 : 0)
    const result = decideAdjust(tenant, at.id, expected, changeOf(o, at), AT)
    outcomes.add(result.kind === 'adjusted' ? 'adjusted' : result.refusal.code)
    if (result.kind === 'adjusted') {
      expect(result.drb.definition.revision).toBe(at.definition.revision + 1)
      const seen = issued.get(at.id) ?? new Set<string>()
      for (const added of result.added) {
        expect(seen.has(added) || at.definition.members.some(member => member.id === added)).toBe(
          false,
        )
        seen.add(added)
      }
      issued.set(at.id, seen)
      tenant.set(at.id, result.drb)
    } else if (at.life.state === 'released') expect(result.refusal.code).toBe('released')
    else if (at.life.state === 'deleted') expect(result.refusal.code).toBe('not-found')
    else if (o.t === 'stale') expect(result.refusal.code).toBe('stale-revision')
    expect(acyclic(tenant)).toBe(true)
    for (const each of tenant.values()) {
      const ids = each.definition.members.map(member => member.id)
      expect(new Set(ids).size).toBe(ids.length)
    }
  }
  return tenant
}

const layerOf = (tenant: Tenant, selection: ResourceRef, onExpand?: (drb: DrbId) => void) =>
  deriveSelection(leavesOf(tenant, selection, onExpand), contributionOf).layer.map(each => each.key)

describe('the pure decisions of DRB hold over random inputs', () => {
  it('P1 to P3: adjustments keep the member graph acyclic, the revision exact, member ids unused, and each refusal its own', () => {
    const outcomes = new Set<string>()
    fc.assert(
      fc.property(fc.array(op, { maxLength: 40 }), ops => void run(ops, outcomes)),
      { numRuns: RUNS },
    )
    expect([...outcomes].sort()).toEqual([
      'adjusted',
      'cycle',
      'not-found',
      'released',
      'stale-revision',
      'unknown-member',
    ])
  })

  it('P4: what a selection gives is the same in any reading order, has no source twice, and comes only from DRBs in use it reaches', () => {
    const lengths = new Set<number>()
    fc.assert(
      fc.property(fc.array(op, { maxLength: 40 }), name, (ops, selected) => {
        const tenant = run(ops)
        const layer = layerOf(tenant, inner(selected))
        lengths.add(layer.length)
        expect(layerOf(new Map([...tenant].reverse()), inner(selected))).toEqual(layer)
        expect(new Set(layer).size).toBe(layer.length)
        const reached = new Set(reach(tenant, inner(selected)))
        for (const key of layer) {
          const owners = [...tenant.values()].filter(
            each =>
              reached.has(each.id) &&
              each.definition.members.some(member =>
                contributionOf({ path: [], member, within: each.id }).layer.some(
                  source => source.key === key,
                ),
              ),
          )
          expect(owners.length).toBeGreaterThan(0)
        }
      }),
      { numRuns: RUNS },
    )
    expect(lengths.size).toBeGreaterThan(2)
  })

  it('P5: the basis of an impact does not depend on the order or the repeats of what was read', () => {
    const texts = fc.array(fc.string(), { maxLength: 5 })
    fc.assert(
      fc.property(texts, texts, texts, texts, (users, subscribers, schedules, unsettled) => {
        const one = canonicalImpact('release', { users, subscribers, schedules, unsettled })
        const other = canonicalImpact('release', {
          users: users.toReversed(),
          subscribers: [...subscribers, ...subscribers],
          schedules: schedules.toReversed(),
          unsettled: [...unsettled].sort(),
        })
        expect(other).toBe(one)
      }),
      { numRuns: RUNS },
    )
  })

  it('P6: a release takes effect only on the basis that holds now; a released DRB is released already; a deleted one is not found', () => {
    const outcomes = new Set<string>()
    const sessions = fc.array(fc.constantFrom('s1', 's2', 's3'), { maxLength: 3 })
    fc.assert(
      fc.property(
        sessions,
        sessions,
        fc.constantFrom(OPEN, RELEASED, DELETED),
        (seen, now, life) => {
          const basis = (users: readonly string[]) =>
            canonicalImpact('release', { users, subscribers: [], schedules: [], unsettled: [] })
          const result = decideClose('release', drb('a', [], life), basis(seen), basis(now))
          outcomes.add(result.kind === 'refused' ? result.refusal.code : result.kind)
          if (life.state === 'open')
            expect(result.kind === 'close').toBe(basis(seen) === basis(now))
          if (life.state === 'released') expect(result).toEqual({ kind: 'already' })
          if (life.state === 'deleted')
            expect(result.kind === 'refused' && result.refusal.code).toBe('not-found')
        },
      ),
      { numRuns: RUNS },
    )
    expect([...outcomes].sort()).toEqual(['already', 'close', 'impact-changed', 'not-found'])
  })

  it('P7: a request key is one call: the same intent recalls it, another intent is a conflict', () => {
    const outcomes = new Set<string>()
    const requests = fc.array(
      fc.record({
        request: fc.constantFrom('k1', 'k2', 'k3'),
        intent: fc.constantFrom('i1', 'i2'),
      }),
      { maxLength: 10 },
    )
    fc.assert(
      fc.property(requests, asked => {
        const entries: Requested[] = []
        for (const { request, intent } of asked) {
          const result = decideRequest(entries, request, intent)
          outcomes.add(result.kind)
          if (result.kind === 'new')
            entries.push({ request, intent, call: `c${String(entries.length)}` })
          else
            expect(result.kind === 'same').toBe(
              entries.find(each => each.request === request)?.intent === intent,
            )
        }
        expect(new Set(entries.map(each => each.request)).size).toBe(entries.length)
      }),
      { numRuns: RUNS },
    )
    expect([...outcomes].sort()).toEqual(['conflict', 'new', 'same'])
  })

  it('P8: the subscriptions kept are within reach, and reach agrees with a breadth-first walk over DRBs in use', () => {
    fc.assert(
      fc.property(
        fc.array(op, { maxLength: 30 }),
        name,
        fc.subarray(NAMES),
        (ops, selected, subscribed) => {
          const tenant = run(ops)
          const oracle = new Set<DrbId>()
          const queue = [id(selected)]
          while (queue.length > 0) {
            const at = queue.shift()!
            const each = tenant.get(at)
            if (oracle.has(at) || each === undefined || each.life.state !== 'open') continue
            oracle.add(at)
            for (const member of each.definition.members)
              if (member.ref.kind === DRB_KIND) queue.push(member.ref.identity as DrbId)
          }
          expect([...reach(tenant, inner(selected))].sort()).toEqual([...oracle].sort())
          const kept = pruneSubscriptions(tenant, inner(selected), new Set(subscribed.map(id)))
          expect([...kept].sort()).toEqual(
            subscribed
              .map(id)
              .filter(each => oracle.has(each))
              .sort(),
          )
        },
      ),
      { numRuns: RUNS },
    )
  })

  it('P9: a path bound to a directory member never leaves its scope', () => {
    const outcomes = new Set<string>()
    const inputs = new Set<string>()
    const letters = fc.constantFrom(
      'a',
      'b',
      '.',
      '..',
      '/',
      '\\',
      '~',
      ':',
      'C:',
      '%2e',
      '\0',
      ' ',
      'é',
      '...',
    )
    fc.assert(
      fc.property(
        fc.array(letters, { maxLength: 8 }).map(parts => parts.join('')),
        input => {
          const bound = bindDirectoryPath('/root/drafts', input)
          inputs.add(input)
          outcomes.add(bound.ok ? 'ok' : bound.reason)
          if (!bound.ok) return
          expect(bound.path.startsWith('/root/drafts/')).toBe(true)
          expect(bound.path.split('/').includes('..')).toBe(false)
          expect(bound.path.includes('\0')).toBe(false)
        },
      ),
      { numRuns: 3000 },
    )
    expect([...outcomes].sort()).toEqual([
      'absolute',
      'empty',
      'nul',
      'ok',
      'outside',
      'scope-root',
    ])
    expect(inputs.size).toBeGreaterThan(1000)
  })

  it('P9b: a bound path is the root and non-empty plain segments, whatever the spelling', () => {
    let state = 0x9e3779b9
    const next = (bound: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) | 0
      return (state >>> 8) % bound
    }
    const pieces = ['a', 'b', 'c', '.', '..', '/', '/', '\\', '//', '.x', '~', 'C:']
    const inputs = new Set<string>()
    const outcomes = new Set<string>()
    for (let run = 0; run < 4000; run += 1) {
      const input = Array.from({ length: next(9) }, () => pieces[next(pieces.length)]).join('')
      inputs.add(input)
      const bound = bindDirectoryPath('/root/drafts/', input)
      outcomes.add(bound.ok ? 'ok' : bound.reason)
      if (!bound.ok) continue
      expect(bound.path.startsWith('/root/drafts/')).toBe(true)
      const segments = bound.path.slice('/root/drafts/'.length).split('/')
      expect(segments.length).toBeGreaterThan(0)
      for (const segment of segments) expect(['', '.', '..']).not.toContain(segment)
      expect(segments.join('/')).toBe(segments.filter(each => each !== '').join('/'))
    }
    console.info(
      `P9b: ${String(inputs.size)} distinct inputs, outcomes ${[...outcomes].sort().join(',')}`,
    )
    expect([...outcomes].sort()).toEqual(['absolute', 'empty', 'ok', 'outside', 'scope-root'])
    expect(inputs.size).toBeGreaterThan(1500)
  })

  it('P10: a DRB reached along two paths gives once, where the walk first reaches it', () => {
    for (const bFirst of [true, false])
      for (const shared of ['w0', 'w1']) {
        const tenant = tenantOf(
          drb('a', bFirst ? [inner('b'), inner('c')] : [inner('c'), inner('b')]),
          drb('b', [workspace('wb'), inner('d')]),
          drb('c', [workspace('wc'), inner('d')]),
          drb('d', [workspace(shared)]),
        )
        expect(layerOf(tenant, inner('a'))).toEqual(
          bFirst ? ['ws:wb', `ws:${shared}`, 'ws:wc'] : ['ws:wc', `ws:${shared}`, 'ws:wb'],
        )
      }
  })

  it('P11: releasing an inner DRB takes away sources only and adds none', () => {
    const shrank = new Set<number>()
    fc.assert(
      fc.property(fc.array(op, { maxLength: 30 }), name, name, (ops, selected, victim) => {
        const tenant = run(ops)
        const gone = tenant.get(id(victim))!
        if (gone.life.state !== 'open' || victim === selected) return
        const before = layerOf(tenant, inner(selected))
        const after = layerOf(
          new Map([...tenant, [gone.id, { ...gone, life: RELEASED }]]),
          inner(selected),
        )
        for (const key of after) expect(before).toContain(key)
        shrank.add(before.length - after.length)
      }),
      { numRuns: RUNS },
    )
    expect(shrank.size).toBeGreaterThan(1)
  })

  it('P12: two adjustments decided on one snapshot each pass and together make a cycle; decided again after the first is written, the second is refused', () => {
    for (const x of NAMES)
      for (const y of NAMES.filter(each => each !== x)) {
        const snapshot = tenantOf(...NAMES.map(each => drb(each)))
        const first = decideAdjust(snapshot, id(x), 1, { add: [{ ref: inner(y), role: ROLE }] }, AT)
        const second = decideAdjust(
          snapshot,
          id(y),
          1,
          { add: [{ ref: inner(x), role: ROLE }] },
          AT,
        )
        if (first.kind !== 'adjusted' || second.kind !== 'adjusted')
          throw new Error('both pass on the snapshot')
        expect([first.touchesGraph, second.touchesGraph]).toEqual([true, true])
        expect(acyclic(new Map([...snapshot, [id(x), first.drb], [id(y), second.drb]]))).toBe(false)
        const written = new Map([...snapshot, [id(x), first.drb]])
        const again = decideAdjust(written, id(y), 1, { add: [{ ref: inner(x), role: ROLE }] }, AT)
        expect(again.kind === 'refused' && [again.refusal.code, again.through]).toEqual([
          'cycle',
          [id(y), id(x), id(y)],
        ])
      }
  })

  it('P13: each DRB is expanded at most once, through any number of stacked diamonds', () => {
    for (let levels = 1; levels <= 12; levels += 1) {
      const drbs: Drb[] = []
      for (let i = 0; i < levels; i += 1) {
        const last = i + 1 === levels
        drbs.push(
          drb(
            `l${String(i)}`,
            last ? [workspace('w')] : [inner(`a${String(i)}`), inner(`b${String(i)}`)],
          ),
        )
        if (!last)
          for (const side of ['a', 'b'])
            drbs.push(drb(`${side}${String(i)}`, [inner(`l${String(i + 1)}`)]))
      }
      const expanded = new Map<DrbId, number>()
      expect(
        layerOf(tenantOf(...drbs), inner('l0'), each =>
          expanded.set(each, (expanded.get(each) ?? 0) + 1),
        ),
      ).toEqual(['ws:w'])
      expect([...new Set(expanded.values())]).toEqual([1])
      expect(expanded.size).toBe(3 * levels - 2)
    }
  })
})
