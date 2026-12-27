import { describe, expect, it } from 'vitest'
import {
  childRecorded,
  closingOf,
  judgeStanding,
  standingOf,
  type RelatedSession,
  type Relation,
  type SessionCreation,
  type SessionFailure,
} from '@omne-harness/session-contract'
import {
  creation,
  evidence,
  memoryOtherAccess,
  operationId,
  sessionId,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { scene } from './scene.ts'

const self = sessionId('child-1')
const parentId = sessionId('session-1')
const basis = evidence('dispatch')
const child: Relation = { kind: 'child', parent: parentId, basis }
const handoff: Relation = { kind: 'handoff', origin: parentId, basis }

const WHOLE = { capabilityId: 'tool.Computer', enforcementKey: 'tool.use' }
const NUMBERS = { ...WHOLE, target: 'com.apple.Numbers' }

const related = (
  depth: number,
  lifecycle: RelatedSession['lifecycle'] = 'dormant',
): RelatedSession => ({
  session: parentId,
  lifecycle,
  tree: { root: depth === 0 ? parentId : sessionId('root'), depth },
})

type Standing = Pick<SessionCreation, 'relation' | 'attendance'>
type Cell = Readonly<{
  name: string
  creation: Standing
  related: RelatedSession | null | undefined
  answer: SessionFailure | Readonly<{ tree: unknown }>
}>

const invalid = (field: string, reason: string): SessionFailure => ({
  kind: 'invalid',
  field,
  reason,
})

const CELLS: readonly Cell[] = [
  {
    name: 'a creation that names the main relation reads no other end',
    creation: { relation: { kind: 'main' } },
    related: undefined,
    answer: { tree: null },
  },
  {
    name: 'a read of some other session is not the other end',
    creation: { relation: child, attendance: 'unattended' },
    related: { ...related(0), session: sessionId('elsewhere') },
    answer: {
      kind: 'unavailable',
      owner: '@omne-harness/session-contract',
      diagnostic: 'the other end of the relation was not read',
    },
  },
  {
    name: 'a main session reads no other end',
    creation: {},
    related: undefined,
    answer: { tree: null },
  },
  {
    name: 'an unattended main session is legal',
    creation: { attendance: 'unattended' },
    related: undefined,
    answer: { tree: null },
  },
  {
    name: 'a child of a root stands at depth 1 under that root',
    creation: { relation: child, attendance: 'unattended' },
    related: related(0),
    answer: { tree: { root: parentId, depth: 1 } },
  },
  {
    name: 'a child may carry permissions of the session that made it',
    creation: {
      relation: {
        ...child,
        carried: [NUMBERS, { ...NUMBERS, target: 'com.apple.Notes' }, WHOLE],
      },
      attendance: 'unattended',
    },
    related: related(0),
    answer: { tree: { root: parentId, depth: 1 } },
  },
  ...(
    [
      ['names no gate', [{ capabilityId: 'tool.Computer', enforcementKey: '' }]],
      ['names an empty target', [{ ...NUMBERS, target: '' }]],
      ['names what is no text', [{ ...WHOLE, enforcementKey: 7 as unknown as string }]],
      ['is there twice', [WHOLE, NUMBERS, { ...WHOLE }]],
    ] as const
  ).map(([what, carried]) => ({
    name: `a carried permission that ${what} is refused`,
    creation: { relation: { ...child, carried }, attendance: 'unattended' as const },
    related: related(0),
    answer: invalid('creation.relation.carried', 'an incomplete or repeated permission'),
  })),
  {
    name: 'a child of a depth 1 session stands at depth 2 under the same root',
    creation: { relation: child, attendance: 'unattended' },
    related: related(1),
    answer: { tree: { root: sessionId('root'), depth: 2 } },
  },
  {
    name: 'a child of a depth 2 session stands at depth 3, the deepest layer',
    creation: { relation: child, attendance: 'unattended' },
    related: related(2),
    answer: { tree: { root: sessionId('root'), depth: 3 } },
  },
  {
    name: 'a child of a depth 3 session is refused',
    creation: { relation: child, attendance: 'unattended' },
    related: related(3),
    answer: invalid('creation.relation', 'the depth would exceed 3'),
  },
  {
    name: 'a child of a session the tenant does not have is denied',
    creation: { relation: child, attendance: 'unattended' },
    related: null,
    answer: { kind: 'denied', action: 'create' },
  },
  {
    name: 'a child of an archived session is refused as archived',
    creation: { relation: child, attendance: 'unattended' },
    related: related(0, 'archived'),
    answer: { kind: 'archived' },
  },
  {
    name: 'a child of a frozen session is refused as frozen',
    creation: { relation: child, attendance: 'unattended' },
    related: related(0, 'frozen'),
    answer: { kind: 'frozen', verdict: null },
  },
  {
    name: 'an attended child is invalid',
    creation: { relation: child, attendance: 'attended' },
    related: related(0),
    answer: invalid('creation.attendance', 'a child session is unattended'),
  },
  {
    name: 'a child that names no attendance is invalid',
    creation: { relation: child },
    related: related(0),
    answer: invalid('creation.attendance', 'a child session is unattended'),
  },
  {
    name: 'a session cannot be its own parent',
    creation: { relation: { kind: 'child', parent: self, basis }, attendance: 'unattended' },
    related: { ...related(0), session: self },
    answer: invalid('creation.relation.parent', 'self parenting'),
  },
  {
    name: 'a relation without a complete basis is invalid',
    creation: {
      relation: { kind: 'child', parent: parentId, basis: { ...basis, digest: '' } },
      attendance: 'unattended',
    },
    related: related(0),
    answer: invalid('creation.relation.basis', 'incomplete evidence'),
  },
  {
    name: 'a relation whose other end nobody read is unavailable',
    creation: { relation: child, attendance: 'unattended' },
    related: undefined,
    answer: {
      kind: 'unavailable',
      owner: '@omne-harness/session-contract',
      diagnostic: 'the other end of the relation was not read',
    },
  },
  {
    name: 'a handoff from a session the tenant does not have is denied',
    creation: { relation: handoff },
    related: null,
    answer: { kind: 'denied', action: 'create' },
  },
  {
    name: 'a handoff is a root, whatever depth its origin stands at',
    creation: { relation: handoff },
    related: related(2),
    answer: { tree: null },
  },
  {
    name: 'a handoff from an archived origin still stands',
    creation: { relation: handoff },
    related: related(0, 'archived'),
    answer: { tree: null },
  },
]

describe('the standing of a session is judged when it is created (SW-I23)', () => {
  it.each(CELLS)('$name', cell => {
    const judged = judgeStanding(self, cell.creation, cell.related)
    expect('kind' in judged && judged.kind === 'rejected' ? judged.failure : judged).toEqual(
      cell.answer,
    )
  })
})

const childCreation = (parent: string, extra: Partial<SessionCreation> = {}) =>
  creation({
    relation: { kind: 'child', parent: sessionId(parent), basis },
    attendance: 'unattended',
    ...extra,
  })

const childEntries = (s: ReturnType<typeof scene>) =>
  s.port.controls
    .entriesOf(s.access.tenant, s.access.session)
    .filter(entry => entry.kind === 'session.child-recorded')

describe('a child session and the record of it in its parent commit together', () => {
  it('fixes relation, tree and attendance on the child and records the child in the parent', async () => {
    const parent = scene()
    await parent.create()
    const before = await parent.read()
    const kid = parent.peer('child-1')
    await kid.create(childCreation('session-1'))
    const created = await kid.read()
    expect(created.relation).toEqual({ kind: 'child', parent: parentId, basis })
    expect(created.tree).toEqual({ root: parentId, depth: 1 })
    expect(created.attendance).toBe('unattended')
    const after = await parent.read()
    expect(after.children).toEqual([sessionId('child-1')])
    expect(BigInt(after.revision)).toBe(BigInt(before.revision) + 1n)
    expect(childEntries(parent)).toHaveLength(1)
  })

  it('keeps what a child may carry as it was at its creation', async () => {
    const parent = scene()
    await parent.create()
    const kid = parent.peer('child-1')
    const relation = { ...child, carried: [NUMBERS, WHOLE] }
    await kid.create(childCreation('session-1', { relation }))
    expect((await kid.read()).relation).toEqual(relation)
  })

  it('recalls the same child for the same request and records it once', async () => {
    const parent = scene()
    await parent.create()
    const kid = parent.peer('child-1')
    await kid.create(childCreation('session-1'))
    const again = await kid.create(childCreation('session-1'))
    expect(again.receipt.recovered).toBe(true)
    expect((await parent.read()).children).toEqual([sessionId('child-1')])
    expect(childEntries(parent)).toHaveLength(1)
  })

  it('lets a tree grow three layers below its root and no further', async () => {
    const root = scene()
    await root.create()
    const first = root.peer('child-1')
    await first.create(childCreation('session-1'))
    const second = root.peer('child-2')
    await second.create(childCreation('child-1'))
    expect((await second.read()).tree).toEqual({ root: parentId, depth: 2 })
    expect((await first.read()).children).toEqual([sessionId('child-2')])
    const third = root.peer('child-3')
    await third.create(childCreation('child-2'))
    expect((await third.read()).tree).toEqual({ root: parentId, depth: 3 })
    const fourth = root.peer('child-4')
    const refused = await fourth.commit({
      kind: 'create',
      input: {
        ...fourth.base,
        operation: operationId('create'),
        creation: childCreation('child-3'),
      },
    })
    expect(refused).toEqual({
      failure: invalid('creation.relation', 'the depth would exceed 3'),
    })
    expect((await third.read()).children ?? []).toEqual([])
    expect(childEntries(third)).toHaveLength(0)
  })

  it('refuses a child of an archived parent and leaves no child behind', async () => {
    const parent = scene()
    await parent.create()
    await parent.control('archive')
    const kid = parent.peer('child-1')
    const refused = await kid.commit({
      kind: 'create',
      input: {
        ...kid.base,
        operation: operationId('create'),
        creation: childCreation('session-1'),
      },
    })
    expect(refused).toEqual({ failure: { kind: 'archived' } })
    expect('failure' in (await kid.port.readWork(kid.access))).toBe(true)
  })

  it('answers a parent of another tenant as it answers a parent that does not exist', async () => {
    const parent = scene()
    await parent.create()
    const foreign = parent.peer('child-1', memoryOtherAccess('tester', 'child-1'))
    const create = (s: ReturnType<typeof scene>, of: string) =>
      s.commit({
        kind: 'create',
        input: { ...s.base, operation: operationId('create'), creation: childCreation(of) },
      })
    const denied = { failure: { kind: 'denied', action: 'create' } }
    expect(await create(foreign, 'session-1')).toEqual(denied)
    expect(await create(parent.peer('child-2'), 'nobody')).toEqual(denied)
    expect((await parent.read()).children ?? []).toEqual([])
  })

  it('creates a handoff as an attended root and records nothing in its origin', async () => {
    const origin = scene()
    await origin.create()
    const before = await origin.read()
    const next = origin.peer('handoff-1')
    await next.create(creation({ relation: { kind: 'handoff', origin: parentId, basis } }))
    const created = await next.read()
    expect(created.relation).toEqual({ kind: 'handoff', origin: parentId, basis })
    expect(created.tree).toBeUndefined()
    expect(await origin.read()).toEqual(before)
  })
})

describe('the resident mark is kept apart from the relation', () => {
  it('marks a main session resident and refuses the mark on a child', async () => {
    const parent = scene()
    await parent.create()
    succeeded(
      await parent.commit({
        kind: 'setResident',
        input: { ...parent.base, operation: operationId('resident'), resident: true },
      }),
      'resident',
    )
    expect((await parent.read()).resident).toBe(true)
    const kid = parent.peer('child-1')
    await kid.create(childCreation('session-1'))
    expect(
      await kid.commit({
        kind: 'setResident',
        input: { ...kid.base, operation: operationId('resident'), resident: true },
      }),
    ).toEqual({ failure: invalid('resident', 'a child cannot become resident') })
    expect((await kid.read()).relation?.kind).toBe('child')
  })
})

describe('what a snapshot says of its standing, and what the parent log takes', () => {
  it('reads a session that names nothing as an attended main session, its own root', async () => {
    const parent = scene()
    await parent.create()
    expect(standingOf(await parent.read())).toEqual({
      relation: { kind: 'main' },
      attendance: 'attended',
      tree: { root: parentId, depth: 0 },
    })
    const kid = parent.peer('child-1')
    await kid.create(childCreation('session-1'))
    expect(standingOf(await kid.read())).toEqual({
      relation: { kind: 'child', parent: parentId, basis },
      attendance: 'unattended',
      tree: { root: parentId, depth: 1 },
    })
  })

  it('reads the closing disposition fixed at creation, custody when the creation names none, and the same once the session moves on', async () => {
    const parent = scene()
    await parent.create()
    expect(closingOf(await parent.read())).toBe('custody')
    const kid = parent.peer('child-1')
    await kid.create(childCreation('session-1', { closing: 'withdraw' }))
    expect(closingOf(await kid.read())).toBe('withdraw')
    await kid.accept('in-1')
    await kid.control('archive')
    expect(closingOf(await kid.read())).toBe('withdraw')
  })

  it('derives the operation of the parent record from the child and its create alone', () => {
    const of = (session: string, operation: string) =>
      childRecorded({
        session: sessionId(session),
        operation: operationId(operation),
        creation: childCreation('session-1'),
      })
    const record = of('child-1', 'create')
    expect(record?.parent).toBe(parentId)
    expect(record?.operation).toBe(
      'sop_50fcb613e04b490d2ff620af096dda6b75865609552afa7262f910920b7a66e7',
    )
    expect(record?.operation).not.toBe(of('child-2', 'create')?.operation)
    expect(record?.operation).not.toBe(of('child-1', 'again')?.operation)
    expect(record?.entry.origin.source.record).toBe(`${operationId('create')}/child-recorded`)
    expect(
      childRecorded({ session: self, operation: operationId('create'), creation: creation() }),
    ).toBeNull()
  })
})
