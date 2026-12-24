import { describe, expect, it } from 'vitest'
import {
  aloneIn,
  applied,
  askedOfOthers,
  holdingOf,
  howOf,
  keepingOf,
  keepsOf,
  markReadonly,
  placeOf,
  seenIs,
  type AttachOperation,
  type DrbId,
  type Entry,
  type Holding,
  type MemberId,
  type ResourceRef,
  type SelectedMember,
} from '../src/index.ts'
import { drb, id, inner, PERSON, RELEASED, workspace } from './world.ts'

const m = (n: number) => `m${String(n)}` as MemberId
const role = { name: 'part', purpose: '' }
const place = (ref: ResourceRef, within: DrbId | null = null): SelectedMember => ({
  from: [],
  within,
  ref,
  role,
  directory: true,
  gave: {
    state: 'given',
    roots: [{ directory: `/${ref.identity}`, name: '', writable: true, scope: {} }],
  },
})
const entry = (at: number | null, ref: ResourceRef, brings = [place(ref)]): Entry => ({
  id: at === null ? null : m(at),
  member: { ref, role },
  brings,
})
const [A, B, C] = [workspace('a'), workspace('b'), workspace('c')]
const NOTE = { kind: 'note', identity: 'n' }

describe('one place, whatever is said of it', () => {
  it('is the same marked or not, however its scope is written, and not another one', () => {
    const at = (scope: ResourceRef['scope']) => placeOf({ ...A, scope: scope! })
    expect(at({ instance: 'i', directory: 'd' })).toBe(at({ directory: 'd', instance: 'i' }))
    expect(at({ instance: 'i', readonly: true })).toBe(at({ instance: 'i' }))
    expect(placeOf(markReadonly(A, true))).toBe(placeOf(A))
    expect(new Set([at({ instance: 'i' }), at({ instance: 'j' }), placeOf(B)]).size).toBe(3)
  })
})

describe('an operation on the list of what is attached', () => {
  const other = entry(3, inner('o'), [place(C, id('o'))])
  const list = [entry(1, NOTE, []), entry(2, A), other, entry(4, B)]
  const changeOf = (operation: AttachOperation, added: Entry | null = null) => {
    const result = applied(list, operation, added)
    if (result.kind === 'refused') return result.refusal.code
    return result.kind === 'unchanged'
      ? 'unchanged'
      : [result.entries.map(each => each.member.ref.identity), result.change]
  }

  it('goes before all that give a directory, and no further, to be the main one', () => {
    expect(changeOf({ kind: 'make-main', what: B })).toEqual([
      ['n', 'b', 'a', id('o')],
      { move: [{ id: m(4), to: 1 }] },
    ])
    expect(changeOf({ kind: 'make-main', what: A })).toBe('unchanged')
    expect(changeOf({ kind: 'make-main', what: NOTE })).toBe('no-directory')
  })

  it('takes the place of the main one', () => {
    const added = entry(null, workspace('d'))
    expect(changeOf({ kind: 'replace', what: added.member.ref }, added)).toEqual([
      ['n', 'd', id('o'), 'b'],
      { remove: [m(2)], add: [{ ...added.member, at: 1 }] },
    ])
  })

  it('marks a directory, and nothing else', () => {
    expect(changeOf({ kind: 'set-readonly', what: B, readonly: true })).toEqual([
      ['n', 'a', id('o'), 'b'],
      { readonly: [{ id: m(4), readonly: true }] },
    ])
    expect(changeOf({ kind: 'set-readonly', what: NOTE, readonly: true })).toBe('no-directory')
    expect(changeOf({ kind: 'set-readonly', what: inner('o'), readonly: true })).toBe(
      'inside-another',
    )
  })

  it('does not reach into a DRB that is attached whole, nor what is not attached', () => {
    for (const kind of ['detach', 'make-main'] as const) {
      expect(changeOf({ kind, what: C })).toBe('inside-another')
      expect(changeOf({ kind, what: workspace('z') })).toBe('not-attached')
    }
    expect(changeOf({ kind: 'attach', what: C }, entry(null, C))).toBe('unchanged')
    const reading = markReadonly(C, true)
    expect(changeOf({ kind: 'attach', what: reading }, entry(null, reading))).toBe(
      'attached-otherwise',
    )
  })
})

describe('where a change is kept', () => {
  it('is told by who the DRB is for and who else works with it', () => {
    const own = { ...drb('a').definition, title: '' as const, onlyFor: 's1' }
    const only = { ...drb('a'), definition: own }
    expect(holdingOf('s1', undefined, 0)).toBe('nothing')
    expect(holdingOf('s1', drb('a', [], RELEASED), 0)).toBe('nothing')
    expect([0, 2].map(others => holdingOf('s1', drb('a'), others))).toEqual([
      'named',
      'named-shared',
    ])
    expect([0, 2].map(others => holdingOf('s1', only, others))).toEqual(['own', 'own-shared'])
    expect([0, 2].map(others => holdingOf('s2', only, others))).toEqual([
      'of-another',
      'of-another',
    ])
  })

  it('needs to know who else does for all but attaching to a DRB of its own', () => {
    expect([askedOfOthers(false, 'attach'), askedOfOthers(false, 'detach')]).toEqual([false, true])
    expect([askedOfOthers(true, 'attach'), askedOfOthers(true, 'detach')]).toEqual([true, true])
  })

  it('is asked only of a named DRB others work with, and a copy is a copy though none do', () => {
    const how = (holding: Holding, way: 'together' | 'copy' | null) => {
      const answer = howOf(holding, 'attach', way, ['s2'])
      return typeof answer === 'string' ? answer : answer.refusal.detail
    }
    expect(how('named-shared', null)).toEqual({ ways: ['together', 'copy'], sessions: ['s2'] })
    expect([how('named-shared', 'together'), how('named-shared', 'copy')]).toEqual([
      'adjust',
      'make',
    ])
    expect([how('named', 'copy'), how('named', 'together')]).toEqual(['make', 'adjust'])
    expect([how('own', 'copy'), how('own-shared', 'copy')]).toEqual(['adjust', 'adjust'])
  })

  it('is by itself for one whole place to write, but never out of a DRB people named', () => {
    const one = [entry(1, A)]
    expect(aloneIn('own', 'adjust', one)).toEqual(A)
    expect(aloneIn('named', 'make', one)).toEqual(A)
    expect(aloneIn('named', 'adjust', one)).toBeNull()
    expect(aloneIn('own', 'adjust', [entry(1, markReadonly(A, true))])).toBeNull()
    expect(aloneIn('own', 'adjust', [entry(1, inner('o'))])).toBeNull()
    expect(aloneIn('own', 'adjust', [...one, entry(2, B)])).toBeNull()
    expect(keepingOf('own', 'adjust', one, A)).toEqual({
      kind: 'select',
      to: { kind: 'resource', ref: A },
    })
    expect(keepingOf('own', 'adjust', one, null)).toEqual({ kind: 'adjust' })
    expect(keepingOf('own', 'adjust', [], null)).toEqual({
      kind: 'select',
      to: { kind: 'emptied' },
    })
    expect(keepingOf('named', 'adjust', [], null)).toEqual({ kind: 'adjust' })
  })
})

describe('the version an asker looked at', () => {
  it('is what is there when the selection is, and the revision of a DRB too', () => {
    const at = drb('a')
    const none = { kind: 'none', emptied: false } as const
    const chosen = { kind: 'drb', drb: at.id } as const
    const resource = { kind: 'resource', ref: A } as const
    expect(seenIs(none, none, undefined)).toBe(true)
    expect(seenIs({ ...none, emptied: true }, none, undefined)).toBe(false)
    expect(seenIs(resource, { ...resource, name: 'a' }, undefined)).toBe(true)
    expect(seenIs({ ...resource, ref: B }, { ...resource, name: 'a' }, undefined)).toBe(false)
    expect(seenIs({ ...chosen, revision: 1 }, chosen, at)).toBe(true)
    expect(seenIs({ ...chosen, revision: 2 }, chosen, at)).toBe(false)
    expect(seenIs({ ...chosen, drb: id('b'), revision: 1 }, chosen, at)).toBe(false)
    expect(seenIs(none, chosen, at)).toBe(false)
  })
})

describe('what is kept of the places for reading only', () => {
  const AGENT = { kind: 'agent', principal: 'p', consumer: 's1' } as const
  const reading = place(markReadonly(A, true))

  it('is each that leaves, with where it was, and is forgotten only when a person lets it be written', () => {
    const kept = { ref: reading.ref, name: 'part', directory: '/a' }
    expect(keepsOf(['s1'], AGENT, [reading, place(B)], [place(B)])).toEqual({
      consumers: ['s1'],
      put: [kept],
      drop: [],
    })
    expect(keepsOf([], AGENT, [reading], [place(A)]).drop).toEqual([])
    expect(keepsOf([], PERSON, [reading, place(B)], [place(A), place(B)])).toMatchObject({
      put: [],
      drop: [A],
    })
    expect(keepsOf([], PERSON, [reading], [reading, place(A)]).drop).toEqual([])
    const silent = { ...reading, gave: { state: 'unread', reason: 'away' } } as const
    expect(keepsOf([], AGENT, [silent], []).put).toEqual([{ ...kept, directory: null }])
  })
})
