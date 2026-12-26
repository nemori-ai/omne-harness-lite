import { describe, expect, it } from 'vitest'
import {
  decideAdjust,
  deriveSelection,
  leavesOf,
  markReadonly,
  memberSchema,
  readsOnly,
  type Contribution,
  type ResourceRef,
} from '../src/index.ts'
import { AT, drb, id, inner, PERSON, ROLE, tenantOf, workspace } from './world.ts'

const scoped = (scope?: ResourceRef['scope']): ResourceRef => ({
  kind: 'workspace',
  identity: 'w1',
  ...(scope === undefined ? {} : { scope }),
})

describe('a directory member marked for reading only', () => {
  it('is marked by readonly: true in its scope and by nothing else', () => {
    const scopes = [undefined, null, 'readonly', [true], {}, { readonly: false }, { readonly: 1 }]
    for (const scope of scopes) expect(readsOnly(scoped(scope))).toBe(false)
    expect(readsOnly(scoped({ readonly: true }))).toBe(true)
    expect(readsOnly(scoped({ instance: 'i', readonly: true }))).toBe(true)
  })

  it('takes and loses the mark with the rest of its scope as it was', () => {
    const plain = scoped({ instance: 'i', directory: 'docs' })
    const marked = markReadonly(plain, true)
    expect(marked).toEqual(scoped({ instance: 'i', directory: 'docs', readonly: true }))
    expect(markReadonly(marked, true)).toEqual(marked)
    expect(markReadonly(marked, false)).toEqual(plain)
    expect(markReadonly(plain, false)).toEqual(plain)
    expect(markReadonly(scoped(), true)).toEqual(scoped({ readonly: true }))
    expect(markReadonly(scoped({ readonly: true }), false)).toEqual(scoped())
  })
})

describe('a member of a kind that gives directories', () => {
  it('carries that in the definition, so which one is first needs nobody to answer', () => {
    const tenant = tenantOf(drb('a'))
    const add = [
      { ref: workspace('w1'), role: ROLE, directory: true as const },
      { ref: { kind: 'asset', identity: 'x' }, role: ROLE },
    ]
    const answer = decideAdjust(tenant, id('a'), 1, { add }, PERSON, AT)
    if (answer.kind !== 'adjusted') throw new Error(answer.refusal.code)
    expect(answer.drb.definition.members).toEqual([
      { id: 'm1', ref: workspace('w1'), role: ROLE, directory: true },
      { id: 'm2', ref: { kind: 'asset', identity: 'x' }, role: ROLE },
    ])
    for (const member of answer.drb.definition.members)
      expect(memberSchema.safeParse(member).success).toBe(true)
    const said = { ...answer.drb.definition.members[1], directory: false }
    expect(memberSchema.safeParse(said).success).toBe(false)
  })
})

describe('one directory that two members give', () => {
  const given = (writable: boolean, note: string): Contribution => ({
    roots: [{ directory: '/w/site', name: 'site', writable, scope: { note } }],
    layer: [],
  })
  const tenant = tenantOf(drb('a', [workspace('w1'), inner('b')]), drb('b', [workspace('w2')]))
  const rootsWhen = (first: boolean, second: boolean) =>
    deriveSelection(leavesOf(tenant, inner('a')), ({ member }) =>
      member.ref.identity === 'w1' ? given(first, 'first') : given(second, 'second'),
    ).roots

  it.each([
    [true, true, 'first'],
    [true, false, 'second'],
    [false, true, 'first'],
    [false, false, 'first'],
  ])('writable %s then %s: one root where it first comes, read only when either is', (a, b, by) => {
    expect(rootsWhen(a, b)).toEqual([
      { directory: '/w/site', name: 'site', writable: a && b, scope: { note: by }, from: ['m1'] },
    ])
  })
})
