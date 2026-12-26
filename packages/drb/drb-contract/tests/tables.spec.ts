import { describe, expect, it } from 'vitest'
import {
  admit,
  aggregate,
  bindDirectoryPath,
  canonicalIntent,
  decideAdjust,
  decideClose,
  deriveSelection,
  definitionSchema,
  drbSchema,
  holdersOf,
  innerAvailability,
  leavesOf,
  membersReached,
  memberAt,
  outersOf,
  pathBetween,
  resourceRefSchema,
  standingOf,
  type DrbId,
  type MemberId,
  type Operation,
  type Standing,
} from '../src/index.ts'
import {
  AT,
  PERSON,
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
      PERSON,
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
    const result = decideAdjust(tenant, id('a'), 1, change, PERSON, AT)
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
      PERSON,
      AT,
    )
    expect(plain.kind === 'adjusted' && plain.touchesGraph).toBe(false)
    for (const change of [
      { remove: [m(9)] },
      { move: [{ id: m(9), to: 0 }] },
      { roles: [{ id: m(9), role: ROLE }] },
    ])
      expect(decideAdjust(tenant, id('a'), 1, change, PERSON, AT)).toMatchObject({
        kind: 'refused',
        refusal: {
          code: 'unknown-member',
          reason: 'no member m9 in this DRB, by its id or as the role of one alone',
        },
      })
  })

  it('refuses a DRB as its own member, and says the revision it stands at when the caller is behind', () => {
    expect(
      decideAdjust(tenant, id('a'), 1, { add: [{ ref: inner('a'), role: ROLE }] }, PERSON, AT),
    ).toMatchObject({
      refusal: { code: 'cycle' },
      through: [id('a'), id('a')],
    })
    expect(decideAdjust(tenant, id('a'), 7, {}, PERSON, AT)).toMatchObject({
      refusal: { code: 'stale-revision' },
      current: 1,
    })
  })

  it('holds at most 64 members', () => {
    const add = Array.from({ length: 63 }, (_, n) => ({
      ref: workspace(`x${String(n)}`),
      role: ROLE,
    }))
    expect(decideAdjust(tenant, id('a'), 1, { add: add.slice(0, 62) }, PERSON, AT).kind).toBe(
      'adjusted',
    )
    expect(decideAdjust(tenant, id('a'), 1, { add }, PERSON, AT)).toMatchObject({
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
        {
          directory: '/w/w2',
          name: 'w2',
          writable: true,
          scope: { read: ['/w/w2'] },
          from: [m(1), m(1)],
        },
        {
          directory: '/w/w1',
          name: 'w1',
          writable: true,
          scope: { read: ['/w/w1'] },
          from: [m(3)],
        },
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

  it('keeps in the walk what is written in a released DRB, and the place of one that is gone, and gives nothing from either', () => {
    const [w1, w2] = [workspace('w1'), workspace('w2')]
    const holding = tenantOf(
      drb('a', [inner('shut'), inner('gone'), inner('never'), inner('deep'), w1]),
      drb('shut', [w2, inner('deep')], RELEASED),
      drb('gone', [], DELETED),
      drb('deep', [workspace('w3')]),
    )
    const reached = membersReached(holding, id('a'))
    expect(
      reached.map(({ path, member, within, state }) => [
        path.join('/'),
        member.ref.identity,
        within,
        state,
      ]),
    ).toEqual([
      ['m1/m1', 'w2', id('shut'), 'closed'],
      ['m1/m2/m1', 'w3', id('deep'), 'closed'],
      ['m2', id('gone'), id('a'), 'gone'],
      ['m3', id('never'), id('a'), 'gone'],
      ['m4/m1', 'w3', id('deep'), 'open'],
      ['m5', 'w1', id('a'), 'open'],
    ])
    expect(leavesOf(holding, inner('a')).map(each => each.path)).toEqual([[m(4), m(1)], [m(5)]])
    expect(membersReached(holding, id('shut')).map(each => each.state)).toEqual([
      'closed',
      'closed',
    ])
    expect(leavesOf(holding, inner('shut'))).toEqual([])
    expect(membersReached(holding, id('gone'))).toEqual([])
  })

  it('names the DRBs in use that hold one as a direct member', () => {
    expect(holdersOf(tenant, id('b'))).toEqual([id('a')])
    expect(holdersOf(tenant, id('a'))).toEqual([])
  })

  it('names the DRBs in use that reach one through members, nearest first, each once', () => {
    const graph = tenantOf(
      drb('b'),
      drb('c', [inner('b')]),
      drb('d', [inner('b')]),
      drb('a', [inner('c'), inner('d'), inner('b')]),
      drb('f', [inner('a')]),
      drb('e', [inner('b')], RELEASED),
    )
    expect(outersOf(graph, id('b'))).toEqual([id('c'), id('d'), id('a'), id('f')])
    expect(outersOf(graph, id('c'))).toEqual([id('a'), id('f')])
    expect(outersOf(graph, id('f'))).toEqual([])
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
    expect(drbSchema.safeParse({ ...open, life: DELETED, definition: emptied }).success).toBe(true)
    expect(definitionSchema.safeParse(emptied).success).toBe(false)
    expect(definitionSchema.safeParse(open.definition).success).toBe(true)
  })
})

describe('the refusals say what and what next', () => {
  const tenant = tenantOf(drb('a', [workspace('w1'), workspace('w2')]), drb('b'))
  const refused = (change: Parameters<typeof decideAdjust>[3], at = 1) => {
    const result = decideAdjust(tenant, id('a'), at, change, PERSON, AT)
    return result.kind === 'refused' ? result : undefined
  }

  it('says the whole of each refusal of an adjustment', () => {
    expect(refused({ remove: [m(9)] })?.refusal).toEqual({
      code: 'unknown-member',
      reason: 'no member m9 in this DRB, by its id or as the role of one alone',
      next: 'show lists the members',
    })
    expect(refused({}, 7)).toEqual({
      kind: 'refused',
      refusal: {
        code: 'stale-revision',
        reason: 'this DRB is at revision 1',
        next: 'show reads it again',
      },
      current: 1,
    })
    const through = [id('b'), id('a'), id('b')]
    const crossed = decideAdjust(
      tenantOf(drb('a', [inner('b')]), drb('b')),
      id('b'),
      1,
      { add: [{ ref: inner('a'), role: ROLE }] },
      PERSON,
      AT,
    )
    expect(crossed).toEqual({
      kind: 'refused',
      refusal: {
        code: 'cycle',
        reason: `adding it would make a cycle: ${through.join(' \u2192 ')}`,
        next: 'leave one of them out',
      },
      through,
    })
    const add = Array.from({ length: 63 }, (_, n) => ({
      ref: workspace(`x${String(n)}`),
      role: ROLE,
    }))
    expect(refused({ add })).toEqual({
      kind: 'refused',
      refusal: {
        code: 'too-many-members',
        reason: 'a DRB holds at most 64 members; this would be 65',
        next: 'put some of them into a DRB of their own and hold that DRB as one member',
      },
      current: 1,
    })
  })

  it('says the whole of each refusal of a standing', () => {
    expect(admit('view', 'absent')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'not-found',
        reason: 'no such DRB',
        next: 'find lists the DRBs of this tenant',
      },
    })
    expect(admit('adjust', 'released')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'released',
        reason: 'this DRB was released: nothing is done through it any more',
        next: 'derive makes a new one from it; show reads what it was',
      },
    })
  })
})

describe('where a member lands', () => {
  const members = (at: number | undefined) => {
    const result = decideAdjust(
      tenantOf(drb('a', [workspace('w1'), workspace('w2')])),
      id('a'),
      1,
      { add: [{ ref: workspace('x'), role: ROLE, ...(at === undefined ? {} : { at }) }] },
      PERSON,
      AT,
    )
    return result.kind === 'adjusted'
      ? result.drb.definition.members.map(each => each.ref.identity)
      : []
  }

  it('puts an added member at its place, at the end when there is no place or it is past the end, at the front when it is before it', () => {
    expect(members(0)).toEqual(['x', 'w1', 'w2'])
    expect(members(1)).toEqual(['w1', 'x', 'w2'])
    expect(members(2)).toEqual(['w1', 'w2', 'x'])
    expect(members(99)).toEqual(['w1', 'w2', 'x'])
    expect(members(undefined)).toEqual(['w1', 'w2', 'x'])
    expect(members(-3)).toEqual(['x', 'w1', 'w2'])
  })

  it('moves the first member like any other', () => {
    const result = decideAdjust(
      tenantOf(drb('a', [workspace('w1'), workspace('w2')])),
      id('a'),
      1,
      { move: [{ id: m(1), to: 1 }] },
      PERSON,
      AT,
    )
    expect(
      result.kind === 'adjusted' && result.drb.definition.members.map(each => each.id),
    ).toEqual([m(2), m(1)])
  })
})

describe('what is a DRB member and what only looks like one', () => {
  const lookalike = workspace(id('b'))
  const tenant = tenantOf(drb('a', [lookalike]), drb('b', [workspace('w')]))

  it('follows only the members that are DRBs, and no edge leaves a DRB that is gone or not there', () => {
    expect(pathBetween(tenant, id('a'), id('b'))).toBeNull()
    expect(holdersOf(tenant, id('b'))).toEqual([])
    expect(memberAt(tenant, id('a'), [m(1), m(1)])).toBeNull()
    expect(leavesOf(tenant, inner('a')).map(each => each.member.ref)).toEqual([lookalike])
    expect(pathBetween(tenantOf(drb('a', [inner('x')])), id('a'), id('b'))).toBeNull()
    expect(leavesOf(tenantOf(drb('a', [inner('x'), workspace('w')])), inner('a')).length).toBe(1)
    expect(
      pathBetween(
        tenantOf(drb('a', [inner('b')]), drb('b', [inner('c')], DELETED)),
        id('a'),
        id('c'),
      ),
    ).toBeNull()
    expect(
      pathBetween(
        tenantOf(drb('a', [inner('b')]), drb('b', [inner('c')], RELEASED)),
        id('a'),
        id('c'),
      ),
    ).toEqual([id('a'), id('b'), id('c')])
  })

  it('ends a walk over a member graph that already holds a cycle', () => {
    const ring = tenantOf(drb('a', [inner('b')]), drb('b', [inner('a')]), drb('c'))
    expect(pathBetween(ring, id('a'), id('c') as DrbId)).toBeNull()
    expect(pathBetween(ring, id('a'), id('b'))).toEqual([id('a'), id('b')])
  })
})

describe('one intent from many keys', () => {
  it('orders keys the same whichever way they came', () => {
    const keys = Array.from({ length: 40 }, (_, n) => `k${String((n * 17) % 40).padStart(2, '0')}`)
    const sorted = keys.toSorted()
    const forward = Object.fromEntries(sorted.map((key, n) => [key, n]))
    const backward = Object.fromEntries(sorted.toReversed().map((key, n) => [key, n]))
    const shuffled = Object.fromEntries(keys.map(key => [key, sorted.indexOf(key)]))
    expect(Object.keys(JSON.parse(canonicalIntent(forward)) as object)).toEqual(sorted)
    expect(canonicalIntent(backward).startsWith('{"k00":39')).toBe(true)
    expect(Object.keys(JSON.parse(canonicalIntent(shuffled)) as object)).toEqual(sorted)
    expect(canonicalIntent({ a: 1, b: 2, c: 3 })).toBe('{"a":1,"b":2,"c":3}')
    expect(canonicalIntent({ b: 2, c: 3, a: 1 })).toBe('{"a":1,"b":2,"c":3}')
  })
})

describe('a path given to a directory member', () => {
  const ROOT = '/r/s'
  const bound = (input: string, root = ROOT) => {
    const result = bindDirectoryPath(root, input)
    return result.ok ? result.path : result.reason
  }

  it('is read below the root, and refused for what leaves it or names nothing', () => {
    const table: readonly (readonly [string, string])[] = [
      ['/x', 'absolute'],
      ['\\x', 'absolute'],
      ['~', 'absolute'],
      ['~/x', 'absolute'],
      ['C:\\x', 'absolute'],
      ['c:/x', 'absolute'],
      ['a:b', 'absolute'],
      ['', 'empty'],
      ['a\0b', 'nul'],
      ['.', 'scope-root'],
      ['./', 'scope-root'],
      ['./.', 'scope-root'],
      ['a/..', 'scope-root'],
      ['a/./..', 'scope-root'],
      ['a/../..', 'outside'],
      ['..', 'outside'],
      ['../x', 'outside'],
      ['a/b/../../..', 'outside'],
      ['a', '/r/s/a'],
      ['a//b', '/r/s/a/b'],
      ['a///b', '/r/s/a/b'],
      ['a/./b', '/r/s/a/b'],
      ['a/b/', '/r/s/a/b'],
      ['a/b//', '/r/s/a/b'],
      ['a\\b', '/r/s/a/b'],
      ['a\\\\b', '/r/s/a/b'],
      ['a/b/../c', '/r/s/a/c'],
      ['a~b', '/r/s/a~b'],
      ['ab:c', '/r/s/ab:c'],
      ['1:x', '/r/s/1:x'],
      ['.../x', '/r/s/.../x'],
      ['a/.x', '/r/s/a/.x'],
    ]
    expect(table.map(([input]) => [input, bound(input)])).toEqual(table)
  })

  it('goes below a root however many slashes end it', () => {
    expect(bound('a', '/r/s/')).toBe('/r/s/a')
    expect(bound('a', '/r/s//')).toBe('/r/s/a')
  })
})
