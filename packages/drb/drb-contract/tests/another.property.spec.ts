import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  DRB_KIND,
  markReadonly,
  membersOfAnother,
  membersReached,
  placeOf,
  readsOnly,
  type Drb,
  type DrbId,
  type Member,
  type MemberId,
  type Tenant,
} from '../src/index.ts'

const idOf = (n: number) => `drb_${String(n)}` as DrbId
const NEW = 'drb_new' as DrbId

/** DRBs that hold places and DRBs after them, so that no member graph has a circle; two may hold the same one. */
const graphs = fc.integer({ min: 1, max: 5 }).chain(size =>
  fc
    .tuple(
      ...Array.from({ length: size }, (_, at) =>
        fc.record({
          released: at === 0 ? fc.constant(false) : fc.boolean(),
          members: fc.array(
            fc.oneof(
              fc.record({ place: fc.integer({ min: 0, max: 6 }), readonly: fc.boolean() }),
              fc.record({ mail: fc.integer({ min: 0, max: 2 }) }),
              ...(at + 1 < size
                ? [fc.record({ inner: fc.integer({ min: at + 1, max: size - 1 }) })]
                : []),
            ),
            { maxLength: 5 },
          ),
        }),
      ),
    )
    .map(drbs => new Map(drbs.map((each, at) => [idOf(at), drbOf(at, each)])) as Tenant),
)

type Held = Readonly<{ place: number; readonly: boolean } | { mail: number } | { inner: number }>
function memberOf(held: Held, at: number): Member {
  const head = {
    id: `m${String(at + 1)}` as MemberId,
    role: { name: `r${String(at)}`, purpose: 'p' },
  }
  if ('inner' in held) return { ...head, ref: { kind: DRB_KIND, identity: idOf(held.inner) } }
  if ('mail' in held)
    return { ...head, ref: { kind: 'mail', identity: `mail-${String(held.mail)}` } }
  const ref = { kind: 'workspace', identity: `/src/${String(held.place)}` }
  if (!held.readonly) return { ...head, ref, directory: true }
  const lets = [{ kind: 'workspace', identity: '/src/0' }]
  return { ...head, ref: markReadonly(ref, true), directory: true, mark: { no: 3, lets } }
}
const drbOf = (
  at: number,
  { released, members }: { released: boolean; members: readonly Held[] },
) =>
  ({
    id: idOf(at),
    definition: { members: members.map(memberOf) },
    life: released ? { state: 'released' } : { state: 'open', sleep: 'awake' },
  }) as unknown as Drb

describe('the members of another DRB like one that is there', () => {
  it('are what it brings, in the same order and roles, but for what is put in place and left out, and nothing taken comes back by another way', () => {
    fc.assert(
      fc.property(
        graphs,
        fc.infiniteStream(fc.constantFrom('put', 'leave', 'keep')),
        (tenant, picks) => {
          const brings = membersReached(tenant, idOf(0)).filter(({ state }) => state === 'open')
          const picked = brings.map(each => ({ ...each, pick: picks.next().value as string }))
          const put = picked.flatMap(({ path, pick, member }) =>
            pick === 'put' && member.directory === true
              ? [
                  {
                    at: path,
                    ref: { kind: 'workspace', identity: `/copy${member.ref.identity}` },
                    directory: true as const,
                  },
                ]
              : [],
          )
          const leave = picked.flatMap(({ path, pick }) => (pick === 'leave' ? [path] : []))
          const made = membersOfAnother(tenant, idOf(0), put, leave)
          if (made.kind !== 'members') throw new Error('every path is there')

          const members = made.members.map((each, at) => ({ id: `m${String(at + 1)}`, ...each }))
          const another = {
            id: NEW,
            definition: { members },
            life: { state: 'open', sleep: 'awake' },
          }
          const after = new Map([...tenant, [NEW, another as unknown as Drb]]) as Tenant
          const told = membersReached(after, NEW).filter(({ state }) => state === 'open')
          const isPut = (path: readonly string[]) => put.some(({ at }) => at.join() === path.join())
          expect(told.map(({ member: { ref, role } }) => ({ ref, role }))).toEqual(
            picked
              .filter(({ pick }) => pick !== 'leave')
              .map(({ path, member: { ref, role } }) => ({
                ref: isPut(path)
                  ? markReadonly(
                      { kind: 'workspace', identity: `/copy${ref.identity}` },
                      readsOnly(ref),
                    )
                  : ref,
                role,
              })),
          )
        },
      ),
      { numRuns: 2_000 },
    )
  })

  it('let be written what they let before, where that is now, and no more', () => {
    const at = (identity: string) => ({ kind: 'workspace', identity })
    const held = [
      { place: 0, readonly: false },
      { place: 1, readonly: true },
      { place: 2, readonly: false },
      { place: 3, readonly: true },
    ]
    const { mark: _mark, ...unmarked } = memberOf(held[3]!, 3)
    const drb = drbOf(0, { released: false, members: held })
    const members = [...drb.definition.members.slice(0, 3), unmarked]
    const tenant = new Map([[idOf(0), { ...drb, definition: { members } } as unknown as Drb]])
    const letsWith = (...put: readonly (readonly [string, string])[]) => {
      const puts = put.map(([id, to]) => ({
        at: [id as MemberId],
        ref: at(to),
        directory: true as const,
      }))
      const made = membersOfAnother(tenant, idOf(0), puts, [])
      return made.kind === 'members' && made.members.map(({ mark }) => mark?.lets.map(placeOf))
    }
    const [source, copy] = ['/src/0', '/copy/0'].map(each => placeOf(at(each)))
    expect(letsWith(['m1', '/copy/0'])).toEqual([undefined, [copy], undefined, []])
    expect(letsWith(['m2', '/copy/1'])).toEqual([undefined, [source], undefined, []])
  })

  it('keep whole a DRB in it that has none of what was taken, and one that is gone', () => {
    const held = [{ place: 0, readonly: false }, { inner: 1 }, { inner: 4 }]
    const tenant = new Map([
      [idOf(0), drbOf(0, { released: false, members: held })],
      [idOf(1), drbOf(1, { released: false, members: [{ place: 1, readonly: false }] })],
    ])
    const inner = [1, 4].map(n => ({ ref: { kind: DRB_KIND, identity: idOf(n) } }))
    const made = membersOfAnother(tenant, idOf(0), [], [['m1' as MemberId]])
    expect(made).toMatchObject({ kind: 'members', members: inner })
  })

  it('are not told when a path names nothing in use', () => {
    const tenant = new Map([
      [idOf(0), drbOf(0, { released: false, members: [{ inner: 1 }] })],
      [idOf(1), drbOf(1, { released: true, members: [{ place: 0, readonly: false }] })],
    ]) as Tenant
    const at = ['m1', 'm1'] as MemberId[]
    const ref = { kind: 'workspace', identity: '/copy/0' }
    expect(membersOfAnother(tenant, idOf(0), [{ at, ref }], [])).toEqual({ kind: 'unnamed', at })
    const nowhere = { at: ['m9' as MemberId], ref }
    expect(membersOfAnother(tenant, idOf(0), [nowhere], [])).toMatchObject({ at: ['m9'] })
    expect(membersOfAnother(tenant, idOf(0), [], [['m9' as MemberId]])).toMatchObject({
      kind: 'unnamed',
    })
    expect(membersOfAnother(tenant, idOf(0), [], [at])).toMatchObject({
      kind: 'members',
      members: [{}],
    })
  })
})
