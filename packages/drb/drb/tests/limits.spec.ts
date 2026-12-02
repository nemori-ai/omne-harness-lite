import { describe, expect, it } from 'vitest'
import {
  DEFINITION_LIMITS,
  MEMBER_LIMIT,
  pageOf,
  type CreateInput,
  type Instant,
  type MemberId,
  type ResourceKind,
} from '@omne-harness/drb-contract'
import { directoryKind } from '../src/testing/index.ts'
import { AGENT, ASKER, PERSON, TENANT, dir, valueOf, world } from './world.ts'

const L = DEFINITION_LIMITS
const of = (length: number) => 'x'.repeat(length)
const member = (name: string, identity = `/${name}`, purpose = '') => ({
  ref: dir(identity),
  role: { name, purpose },
})
const input = (over: Partial<CreateInput> = {}): CreateInput => ({
  title: 'Spring',
  purpose: '',
  scope: '',
  members: [member('notes')],
  request: 'r1',
  ...over,
})
const many = (count: number) => Array.from({ length: count }, (_, at) => member(`m${String(at)}`))
const refusalOf = (
  outcome: Awaited<ReturnType<ReturnType<typeof world>['services']['manage']['create']>>,
) => (outcome.kind === 'refused' ? outcome.refusal : outcome.kind)

/** One row per thing a definition holds: what is given at the limit, and what one beyond it is told. */
const CELLS: readonly (readonly [
  string,
  (length: number) => Partial<CreateInput>,
  number,
  string,
])[] = [
  ['title', n => ({ title: of(n) }), L.title, 'the title has 121 characters; it holds at most 120'],
  [
    'purpose',
    n => ({ purpose: of(n) }),
    L.purpose,
    'the purpose has 601 characters; it holds at most 600',
  ],
  ['scope', n => ({ scope: of(n) }), L.scope, 'the scope has 601 characters; it holds at most 600'],
  [
    'role name',
    n => ({ members: [member('notes'), member(of(n))] }),
    L.roleName,
    'the role name of member 2 has 81 characters; it holds at most 80',
  ],
  [
    'role purpose',
    n => ({ members: [member('notes', '/notes', of(n))] }),
    L.rolePurpose,
    'the role purpose of member 1 has 401 characters; it holds at most 400',
  ],
  [
    'identity',
    n => ({ members: [member('notes', `/${of(n - 1)}`)] }),
    L.identity,
    'the identity of member 1 has 501 characters; it holds at most 500',
  ],
  [
    'reason not to sleep',
    n => ({ sleep: { kind: 'never', reason: of(n) } }),
    L.neverReason,
    'the reason not to sleep has 201 characters; it holds at most 200',
  ],
]

describe('what a definition holds: at the limit it is kept, one beyond is refused with the limit, what was given and what to do', () => {
  it.each(CELLS)('%s', async (_name, over, limit, reason) => {
    const w = world([])
    const kept = await w.services.manage.create(ASKER, AGENT, input(over(limit)))
    expect(kept.kind).toBe('done')
    const refused = refusalOf(
      await w.services.manage.create(ASKER, AGENT, input({ ...over(limit + 1), request: 'r2' })),
    )
    expect(refused).toMatchObject({ code: 'too-long', reason })
    expect((refused as { next: string }).next.length).toBeGreaterThan(20)
    const stored = await w.store.live(TENANT)
    expect(stored.kind === 'read' && stored.value.length).toBe(1)
  })

  it('members: 64 are kept, 65 are refused with both numbers, on create and on adjust', async () => {
    const w = world([])
    const full = valueOf(
      await w.services.manage.create(ASKER, AGENT, input({ members: many(MEMBER_LIMIT) })),
    )
    expect(full.drb.definition.members).toHaveLength(64)
    const over = {
      code: 'too-many-members',
      reason: 'a DRB holds at most 64 members; this would be 65',
      next: 'put some of them into a DRB of their own and hold that DRB as one member',
    }
    expect(
      refusalOf(
        await w.services.manage.create(
          ASKER,
          AGENT,
          input({ members: many(MEMBER_LIMIT + 1), request: 'r2' }),
        ),
      ),
    ).toEqual(over)
    const adjusted = await w.services.manage.adjust(ASKER, AGENT, full.drb.id, 1, {
      add: [member('one-more')],
    })
    expect(adjusted.kind === 'refused' && adjusted.refusal).toEqual({
      ...over,
      detail: expect.anything(),
    })
    const swapped = await w.services.manage.adjust(ASKER, AGENT, full.drb.id, 1, {
      remove: ['m1' as MemberId],
      add: [member('one-more')],
    })
    expect(swapped.kind).toBe('done')
  })

  it('an adjustment is held to the same limits, and an empty title or minutes out of range are told as such', async () => {
    const w = world([])
    const id = await w.make('Spring', [['notes', dir('/notes')]])
    const adjust = async (change: Parameters<typeof w.services.manage.adjust>[4]) => {
      const outcome = await w.services.manage.adjust(ASKER, AGENT, id, 1, change)
      return outcome.kind === 'refused'
        ? [outcome.refusal.code, outcome.refusal.reason]
        : outcome.kind
    }
    expect(await adjust({ title: of(L.title + 1) })).toEqual([
      'too-long',
      'the title has 121 characters; it holds at most 120',
    ])
    expect(await adjust({ title: '' })).toEqual(['empty', 'the title is empty'])
    expect(await adjust({ sleep: { kind: 'idle', afterMinutes: L.idleMinutes + 1 } })).toEqual([
      'out-of-range',
      'afterMinutes is 525601; it is a whole number from 1 to 525600 (a year)',
    ])
    expect(
      await adjust({ roles: [{ id: 'm1' as MemberId, role: { name: '', purpose: '' } }] }),
    ).toEqual(['empty', 'the role name of member 1 is empty'])
    expect(valueOf(await w.services.manage.show(ASKER, id)).drb.definition.revision).toBe(1)
  })
})

describe('reading the record: what one read leaves out is counted or marked', () => {
  it('show counts every entry of the record beside the latest it shows', async () => {
    const w = world([])
    const id = await w.make('Spring', [['notes', dir('/notes')]])
    for (let at = 0; at < 30; at += 1)
      valueOf(
        await w.services.use.note(ASKER, PERSON, {
          drb: id,
          member: null,
          words: `n${String(at)}`,
          request: null,
        }),
      )
    const view = valueOf(await w.services.manage.show(ASKER, id))
    expect([view.recorded, view.recent.length, view.recent.at(-1)?.seq]).toEqual([31, 20, 31])
  })

  it('a read asked one beyond its limit tells whether more is there', async () => {
    const w = world([])
    const id = await w.make('Spring', [['notes', dir('/notes')]])
    for (const words of ['a', 'b', 'c'])
      valueOf(
        await w.services.use.note(ASKER, PERSON, { drb: id, member: null, words, request: null }),
      )
    const read = async (limit: number) =>
      pageOf(valueOf(await w.services.manage.history(ASKER, id, 0, limit + 1)), limit)
    expect([(await read(3)).items.length, (await read(3)).more]).toEqual([3, true])
    expect([(await read(4)).items.length, (await read(4)).more]).toEqual([4, false])
  })

  it('history by kind finds an entry however many entries of other kinds lie before it', async () => {
    const w = world([])
    const id = await w.make('Spring', [['notes', dir('/notes')]])
    const at = '2026-11-30T12:00:00.000Z' as Instant
    for (let n = 0; n < 2_100; n += 1) {
      const what = { kind: 'note', member: null, words: 'n', request: null } as const
      await w.store.note(TENANT, { drb: id, by: PERSON, at, what })
    }
    valueOf(await w.services.manage.adjust(ASKER, AGENT, id, 1, { purpose: 'later' }))
    const found = valueOf(await w.services.manage.history(ASKER, id, 1, 5, ['adjusted']))
    expect(found.map(each => [each.seq, each.what.kind])).toEqual([[2_102, 'adjusted']])
    expect(valueOf(await w.services.manage.show(ASKER, id)).recorded).toBe(2_102)
  })
})

describe('the time one answer of a resource kind may take', () => {
  it('a kind that does not answer in time is told with the time, that only this member is affected and to ask again', async () => {
    const silent: ResourceKind = {
      ...directoryKind(),
      availability: () => new Promise(() => undefined),
    }
    const w = world([], { kinds: { silent } })
    const id = await w.make('Spring', [
      ['notes', dir('/notes')],
      ['mail', { kind: 'silent', identity: 'x' }],
    ])
    const view = valueOf(await w.services.manage.show(ASKER, id))
    expect(view.members?.map(each => each.availability)).toEqual([
      { state: 'ready' },
      {
        state: 'basis-unavailable',
        reason:
          'the resource kind "silent" did not answer within 0.2 s, the time one answer may take; only this member is affected, ask again',
      },
    ])
  })
})
