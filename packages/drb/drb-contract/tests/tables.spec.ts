import { describe, expect, it } from 'vitest'
import {
  admit,
  aggregate,
  canonicalIntent,
  decideAdjust,
  decideClose,
  deriveSelection,
  definitionSchema,
  drbSchema,
  holdersOf,
  innerAvailability,
  leavesOf,
  memberAt,
  resourceRefSchema,
  standingOf,
  type MemberId,
  type Operation,
  type Standing,
} from '../src/index.ts'
import {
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

const m = (n: number) => `m${String(n)}` as MemberId

describe('the lifecycle table', () => {
  const STANDINGS: readonly Standing[] = ['awake', 'sleeping', 'released', 'deleted', 'absent']
  const row = (operation: Operation) =>
    STANDINGS.map(standing => {
      const admission = admit(operation, standing)
      return admission.kind === 'refused' ? admission.refusal.code : admission.kind
    })

  it('answers every operation in every standing', () => {
    expect({
      view: row('view'),
      adjust: row('adjust'),
      sleep: row('sleep'),
      wake: row('wake'),
      impact: row('impact'),
      release: row('release'),
      derive: row('derive'),
      delete: row('delete'),
      work: row('work'),
    }).toEqual({
      view: ['admitted', 'admitted', 'admitted', 'not-found', 'not-found'],
      adjust: ['admitted', 'admitted', 'released', 'not-found', 'not-found'],
      sleep: ['admitted', 'idempotent', 'released', 'not-found', 'not-found'],
      wake: ['idempotent', 'admitted', 'released', 'not-found', 'not-found'],
      impact: ['admitted', 'admitted', 'idempotent', 'not-found', 'not-found'],
      release: ['admitted', 'admitted', 'idempotent', 'not-found', 'not-found'],
      derive: ['admitted', 'admitted', 'admitted', 'not-found', 'not-found'],
      delete: ['admitted', 'admitted', 'admitted', 'idempotent', 'not-found'],
      work: ['admitted', 'admitted', 'released', 'not-found', 'not-found'],
    })
  })

  it('reads the standing of a DRB from its life, and of none as absent', () => {
    const sleeping = { state: 'open', sleep: 'sleeping' } as const
    expect([OPEN, sleeping, RELEASED, DELETED].map(life => standingOf(drb('a', [], life)))).toEqual(
      ['awake', 'sleeping', 'released', 'deleted'],
    )
    expect(standingOf(undefined)).toBe('absent')
  })

  it('deletes a released DRB, and a DRB in use only on the basis that holds', () => {
    expect(decideClose('delete', drb('a', [], RELEASED), 'b', 'b')).toEqual({ kind: 'close' })
    expect(decideClose('delete', drb('a', [], DELETED), 'x', 'b')).toEqual({ kind: 'already' })
    expect(decideClose('delete', drb('a'), 'old', 'new')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'impact-changed',
        reason: 'what this touches changed since the impact was read',
        next: 'read the impact again and confirm the new basis',
      },
      basis: 'new',
    })
    expect(decideClose('release', undefined, 'b', 'b')).toMatchObject({
      refusal: { code: 'not-found' },
    })
  })
})

describe('an adjustment', () => {
  const tenant = tenantOf(drb('a', [workspace('w1'), workspace('w2')]), drb('b'))

  it('changes what it names and keeps the rest, at the next revision', () => {
    const result = decideAdjust(
      tenant,
      id('a'),
      1,
      { title: 'A', sleep: { kind: 'idle', afterMinutes: 30 } },
      AT,
    )
    expect(result.kind === 'adjusted' && result.drb.definition).toEqual({
      ...tenant.get(id('a'))!.definition,
      revision: 2,
      title: 'A',
      sleep: { kind: 'idle', afterMinutes: 30 },
    })
  })

  it('adds at a place, removes, moves and renames; a member taken away and added again is a new one', () => {
    const change = {
      remove: [m(1)],
      add: [
        { ref: workspace('w1'), role: ROLE, at: 0 },
        { ref: inner('b'), role: ROLE },
      ],
      move: [{ id: m(2), to: 9 }],
      roles: [{ id: m(3), role: { name: 'drafts', purpose: 'what is written' } }],
    }
    const result = decideAdjust(tenant, id('a'), 1, change, AT)
    if (result.kind !== 'adjusted') throw new Error('refused')
    expect(
      result.drb.definition.members.map(member => [
        member.id,
        member.ref.identity,
        member.role.name,
      ]),
    ).toEqual([
      ['m3', 'w1', 'drafts'],
      ['m4', id('b'), 'part'],
      ['m2', 'w2', 'part'],
    ])
    expect([result.added, result.drb.minted, result.touchesGraph]).toEqual([[m(3), m(4)], 4, true])
  })

  it('does not touch the member graph without a DRB added, and refuses a member it does not have by name', () => {
    const plain = decideAdjust(
      tenant,
      id('a'),
      1,
      { add: [{ ref: workspace('w3'), role: ROLE }] },
      AT,
    )
    expect(plain.kind === 'adjusted' && plain.touchesGraph).toBe(false)
    for (const change of [
      { remove: [m(9)] },
      { move: [{ id: m(9), to: 0 }] },
      { roles: [{ id: m(9), role: ROLE }] },
    ])
      expect(decideAdjust(tenant, id('a'), 1, change, AT)).toMatchObject({
        kind: 'refused',
        refusal: { code: 'unknown-member', reason: 'no member m9 in this DRB' },
      })
  })

  it('refuses a DRB as its own member, and says the revision it stands at when the caller is behind', () => {
    expect(
      decideAdjust(tenant, id('a'), 1, { add: [{ ref: inner('a'), role: ROLE }] }, AT),
    ).toMatchObject({
      refusal: { code: 'cycle' },
      through: [id('a'), id('a')],
    })
    expect(decideAdjust(tenant, id('a'), 7, {}, AT)).toMatchObject({
      refusal: { code: 'stale-revision' },
      current: 1,
    })
  })

  it('holds at most 64 members', () => {
    const add = Array.from({ length: 63 }, (_, n) => ({
      ref: workspace(`x${String(n)}`),
      role: ROLE,
    }))
    expect(decideAdjust(tenant, id('a'), 1, { add: add.slice(0, 62) }, AT).kind).toBe('adjusted')
    expect(decideAdjust(tenant, id('a'), 1, { add }, AT)).toMatchObject({
      refusal: { code: 'too-many-members' },
    })
  })
})

describe('members and what they answer', () => {
  const tenant = tenantOf(
    drb('a', [workspace('w1'), inner('b'), inner('c')]),
    drb('b', [workspace('w2')]),
    drb('c', [workspace('w3')], RELEASED),
    drb('d', [inner('b')], RELEASED),
  )

  it('finds a member by its path from the outside in, and none through a DRB not in use or past a leaf', () => {
    expect(memberAt(tenant, id('a'), [m(1)])?.member.ref).toEqual(workspace('w1'))
    expect(memberAt(tenant, id('a'), [m(2), m(1)])).toEqual({
      member: tenant.get(id('b'))!.definition.members[0],
      within: id('b'),
    })
    expect(memberAt(tenant, id('a'), [m(2)])?.within).toBe(id('a'))
    for (const path of [[], [m(9)], [m(3), m(1)], [m(1), m(1)], [m(2), m(9)]])
      expect(memberAt(tenant, id('a'), path)).toBeNull()
  })

  it('gives a directory and a source once, from the member the walk reaches first', () => {
    const twice = tenantOf(
      drb('a', [inner('b'), workspace('w2'), workspace('w1')]),
      drb('b', [workspace('w2')]),
    )
    expect(deriveSelection(leavesOf(twice, inner('a')), contributionOf)).toEqual({
      roots: [
        { directory: '/w/w2', scope: { read: ['/w/w2'] }, from: [m(1), m(1)] },
        { directory: '/w/w1', scope: { read: ['/w/w1'] }, from: [m(3)] },
      ],
      layer: [
        { key: 'ws:w2', source: 'w2', from: [m(1), m(1)] },
        { key: 'ws:w1', source: 'w1', from: [m(3)] },
      ],
    })
    expect(deriveSelection(leavesOf(twice, workspace('w1')), contributionOf)).toEqual({
      roots: [],
      layer: [],
    })
    expect(deriveSelection(leavesOf(twice, null), contributionOf)).toEqual({ roots: [], layer: [] })
  })

  it('names the DRBs in use that hold one as a direct member', () => {
    expect(holdersOf(tenant, id('b'))).toEqual([id('a')])
    expect(holdersOf(tenant, id('a'))).toEqual([])
  })

  it('marks each member and infers nothing about the whole', () => {
    const answers = [
      { member: m(1), availability: { state: 'ready' } },
      { member: m(2), availability: { state: 'missing', condition: 'login', next: 'connect it' } },
      { member: m(3), availability: { state: 'unavailable', reason: 'gone' } },
      { member: m(4), availability: { state: 'basis-unavailable', reason: 'threw' } },
    ] as const
    expect(aggregate(answers)).toEqual({ members: answers, ready: 1, notReady: 2, unknown: 1 })
    expect(
      ['awake', 'sleeping', 'released', 'deleted', 'absent'].map(each =>
        innerAvailability(each as Standing),
      ),
    ).toEqual([
      { state: 'ready' },
      { state: 'ready' },
      { state: 'unavailable', reason: 'this DRB was released' },
      { state: 'unavailable', reason: 'no such DRB' },
      { state: 'unavailable', reason: 'no such DRB' },
    ])
  })

  it('reads one intent from two spellings of one input', () => {
    expect(canonicalIntent({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[2,{"y":2,"z":1}]},"b":1}',
    )
  })

  it('parses the values that cross a boundary and refuses what is none', () => {
    expect(drbSchema.parse(drb('a', [workspace('w1')]))).toEqual(drb('a', [workspace('w1')]))
    expect(
      resourceRefSchema.safeParse({ kind: 'canvas.pile', identity: 'p1', scope: { a: [1] } })
        .success,
    ).toBe(true)
    for (const kind of ['Workspace', 'a.b.c', '', '.x'])
      expect(resourceRefSchema.safeParse({ kind, identity: 'x' }).success).toBe(false)
    expect(drbSchema.safeParse({ ...drb('a'), id: 'a' }).success).toBe(false)
  })

  it('holds a deleted DRB with its emptied definition, and asks a title of a definition that is given', () => {
    const open = drb('a', [workspace('w1')])
    const emptied = { ...open.definition, title: '', purpose: '', scope: '', members: [] }
    expect(drbSchema.safeParse({ ...open, definition: emptied }).success).toBe(true)
    expect(definitionSchema.safeParse(emptied).success).toBe(false)
    expect(definitionSchema.safeParse(open.definition).success).toBe(true)
  })
})
