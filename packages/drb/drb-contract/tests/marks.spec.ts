import { describe, expect, it } from 'vitest'
import {
  decideAdjust,
  definitionProblem,
  markReadonly,
  marksIn,
  markText,
  parseMark,
  standingMark,
  type Actor,
  type Drb,
  type DrbId,
  type MemberId,
  type PlacedChange,
  type ResourceRef,
} from '../src/index.ts'
import { AT, drb, id, inner, PERSON, ROLE, tenantOf, workspace } from './world.ts'

const AGENT: Actor = { kind: 'agent', principal: 'p1', consumer: 's1' }
const X = workspace('x')
const S = workspace('s')
const m = (n: number) => `m${String(n)}` as MemberId
const place = (ref: ResourceRef) => ({ ref, role: ROLE, directory: true as const })
const plain = (ref: ResourceRef) => ({ ref, role: ROLE })

/** DRBs that change one after another; a change that is refused answers its code. */
function openTenant(...names: readonly string[]) {
  const tenant = new Map<DrbId, Drb>(tenantOf(...names.map(name => drb(name))))
  const at = (name: string) => tenant.get(id(name))!
  const find = (each: DrbId) => tenant.get(each)
  return {
    at,
    find,
    change(name: string, by: Actor, change: PlacedChange): string {
      const answer = decideAdjust(tenant, id(name), at(name).definition.revision, change, by, AT)
      if (answer.kind === 'refused') return answer.refusal.code
      tenant.set(answer.drb.id, answer.drb)
      return 'done'
    },
    /** The members, those for reading only with an r, then the ones taken away that are kept. */
    shown(name: string): string {
      const { members, kept = [] } = at(name).definition
      const said = ({ id: at, ref }: (typeof members)[number]) =>
        `${at}${markReadonly(ref, true) === ref ? 'r' : ''}`
      return `${members.map(said).join(' ')} | ${kept.map(said).join(' ')}`.trim()
    },
    marks: (name: string) => marksIn(find, id(name)).map(({ mark }) => markText(mark)),
  }
}

describe('the text of a mark', () => {
  it('is read back as it was written, and nothing else is', () => {
    const mark = { root: id('d'), path: [m(3), m(1)], no: 7 }
    expect(markText(mark)).toBe(`${id('d')}/m3/m1#7`)
    expect(parseMark(markText(mark))).toEqual(mark)
    expect(parseMark(markText({ ...mark, no: 'bars' }))).toEqual({ ...mark, no: 'bars' })
    for (const text of ['', 'x', id('d'), `${id('d')}#1`, `${id('d')}/m1`, `${id('d')}/m1#0`])
      expect(parseMark(text)).toBeNull()
  })
})

// How `x` stands in the DRB before, and what each does to it. `|` parts the members from those taken away and kept.
type From = 'none' | 'written' | 'read' | 'taken'
const adds = (ref: ResourceRef): PlacedChange => ({ add: [place(ref)] })
const OPERATIONS: Readonly<Record<string, PlacedChange>> = {
  'attached to be written': adds(X),
  'attached to be read': adds(markReadonly(X, true)),
  'taken away': { remove: [m(1)] },
  'taken away and attached to be written': { remove: [m(1)], ...adds(X) },
  marked: { readonly: [{ id: m(1), readonly: true }] },
  unmarked: { readonly: [{ id: m(1), readonly: false }] },
}
const TABLE: Readonly<Record<string, readonly [Actor, Readonly<Record<From, string>>]>> = {
  'an agent, attached to be written': [
    AGENT,
    { none: 'm1 |', written: 'm1 |', read: 'attached-otherwise', taken: 'm1r |' },
  ],
  'an agent, attached to be read': [
    AGENT,
    { none: 'm1r |', written: 'attached-otherwise', read: 'm1r |', taken: 'm1r |' },
  ],
  'an agent, taken away': [
    AGENT,
    { none: 'unknown-member', written: '|', read: '| m1r', taken: 'unknown-member' },
  ],
  'an agent, taken away and attached to be written': [
    AGENT,
    { none: 'unknown-member', written: 'm2 |', read: 'm1r |', taken: 'unknown-member' },
  ],
  'an agent, marked': [
    AGENT,
    { none: 'unknown-member', written: 'm1r |', read: 'm1r |', taken: 'unknown-member' },
  ],
  'an agent, unmarked': [
    AGENT,
    { none: 'unknown-member', written: 'm1 |', read: 'only-a-person', taken: 'only-a-person' },
  ],
  'a person, attached to be written': [
    PERSON,
    { none: 'm1 |', written: 'm1 |', read: 'm1 |', taken: 'm1 |' },
  ],
  'a person, attached to be read': [
    PERSON,
    { none: 'm1r |', written: 'attached-otherwise', read: 'm1r |', taken: 'm1r |' },
  ],
  'a person, taken away': [PERSON, { none: 'unknown-member', written: '|', read: '|', taken: '|' }],
  'a person, marked': [
    PERSON,
    { none: 'unknown-member', written: 'm1r |', read: 'm1r |', taken: 'unknown-member' },
  ],
  'a person, unmarked': [
    PERSON,
    { none: 'unknown-member', written: 'm1 |', read: 'm1 |', taken: '|' },
  ],
}

describe('a place in a DRB, for every way it stands and every way it is changed', () => {
  const given = (from: From) => {
    const world = openTenant('d')
    if (from !== 'none') world.change('d', PERSON, adds(markReadonly(X, from !== 'written')))
    if (from === 'taken') world.change('d', AGENT, { remove: [m(1)] })
    return world
  }
  it.each(Object.entries(TABLE))('%s', (name, [by, row]) => {
    const operation = OPERATIONS[name.slice(name.indexOf(', ') + 2)]!
    for (const [from, after] of Object.entries(row)) {
      const world = given(from as From)
      const answer = world.change('d', by, operation)
      expect([from, answer === 'done' ? world.shown('d') : answer]).toEqual([from, after])
    }
  })
})

describe('a mark', () => {
  it('is another one when it is made again, and the same when an agent takes the place away and back', () => {
    const world = openTenant('d')
    world.change('d', PERSON, adds(markReadonly(X, true)))
    const [first] = world.marks('d')
    world.change('d', AGENT, { remove: [m(1)] })
    expect(world.marks('d')).toEqual([first])
    world.change('d', AGENT, adds(X))
    expect(world.marks('d')).toEqual([first])
    world.change('d', AGENT, { readonly: [{ id: m(1), readonly: true }] })
    const again = world.marks('d')
    expect([again.length, again[0] === first]).toEqual([1, false])
    world.change('d', PERSON, { readonly: [{ id: m(1), readonly: false }] })
    expect(world.marks('d')).toEqual([])
    world.change('d', AGENT, { readonly: [{ id: m(1), readonly: true }] })
    expect(world.marks('d')).toHaveLength(1)
    expect(world.marks('d')).not.toEqual([first])
    expect(standingMark(world.find, parseMark(first!)!)).toBeNull()
  })

  it('lets be written what could be when it was made and what a person lets since, not what an agent attaches', () => {
    const world = openTenant('d')
    world.change('d', PERSON, adds(S))
    world.change('d', AGENT, adds(markReadonly(X, true)))
    world.change('d', AGENT, adds(workspace('later')))
    const lets = () => marksIn(world.find, id('d'))[0]!.lets.map(ref => ref.identity)
    expect(lets()).toEqual(['s'])
    world.change('d', PERSON, adds(workspace('let')))
    expect(lets()).toEqual(['s', 'let'])
    // An agent may say of what it attached that it can be written, and opens nothing in the marked place by that.
    expect(world.change('d', AGENT, { readonly: [{ id: m(3), readonly: false }] })).toBe('done')
    expect(lets()).toEqual(['s', 'let'])
    // Attached already, and said again by a person to be written.
    world.change('d', PERSON, { readonly: [{ id: m(3), readonly: false }] })
    expect(lets()).toEqual(['s', 'let', 'later'])
    world.change('d', AGENT, { remove: [m(2)] })
    world.change('d', PERSON, adds(workspace('after')))
    expect(lets()).toEqual(['s', 'let', 'later', 'after'])
  })

  it('is no mark on a member that gives no directory, whatever its scope says', () => {
    const world = openTenant('d')
    const note = { kind: 'note', identity: 'n', scope: { readonly: true } }
    world.change('d', AGENT, { add: [plain(note)] })
    expect(world.marks('d')).toEqual([])
    expect(world.change('d', AGENT, { remove: [m(1)] })).toBe('done')
    expect(world.shown('d')).toBe('|')
  })
})

describe('a DRB held in another', () => {
  const nested = () => {
    const world = openTenant('d', 'e')
    world.change('e', PERSON, adds(markReadonly(X, true)))
    world.change('d', PERSON, { add: [plain(inner('e'))] })
    return world
  }
  const INSIDE = `${id('d')}/m1/m1#2`

  it('brings its marks by the way it is held, and keeps only those there were when an agent takes it away', () => {
    const world = nested()
    expect(world.marks('d')).toEqual([INSIDE])
    world.change('d', AGENT, { remove: [m(1)] })
    world.change('e', AGENT, adds(markReadonly(S, true)))
    expect(world.shown('d')).toBe('| m1')
    expect(world.marks('d')).toEqual([INSIDE])
    world.change('d', AGENT, { add: [plain(inner('e'))] })
    expect(world.marks('d')).toEqual([INSIDE, `${id('d')}/m1/m2#3`])
  })

  it('takes them along when a person takes it away, and when a person lets go in it', () => {
    const away = nested()
    away.change('d', PERSON, { remove: [m(1)] })
    const freed = nested()
    freed.change('d', AGENT, { remove: [m(1)] })
    freed.change('e', PERSON, { readonly: [{ id: m(1), readonly: false }] })
    for (const world of [away, freed]) {
      expect(world.marks('d')).toEqual([])
      expect(standingMark(world.find, parseMark(INSIDE)!)).toBeNull()
    }
  })

  it('leaves nothing behind that marks nothing', () => {
    const world = openTenant('d', 'e')
    world.change('d', PERSON, { add: [plain(inner('e'))] })
    world.change('d', AGENT, { remove: [m(1)] })
    expect(world.shown('d')).toBe('|')
  })
})

describe('a member that keeps others from being written by what it is', () => {
  it('stays kept when an agent takes it away, marked or not, until a person takes it away', () => {
    const world = openTenant('d')
    world.change('d', AGENT, { add: [{ ...place(markReadonly(X, true)), bars: true }] })
    const bars = `${id('d')}/m1#bars`
    expect(world.marks('d')).toEqual([`${id('d')}/m1#2`, bars])
    world.change('d', AGENT, { remove: [m(1)] })
    world.change('d', PERSON, { readonly: [{ id: m(1), readonly: false }] })
    expect(world.marks('d')).toEqual([bars])
    world.change('d', AGENT, adds(markReadonly(X, true)))
    expect(world.shown('d')).toBe('m1r |')
    expect(world.marks('d')).toEqual([`${id('d')}/m1#5`, bars])
    world.change('d', PERSON, { remove: [m(1)] })
    expect(world.marks('d')).toEqual([])
  })
})

it('counts what was taken away and is kept against the most a DRB holds, and never refuses taking away', () => {
  const world = openTenant('d')
  const many = Array.from({ length: 64 }, (_, at) => place(workspace(`w${String(at)}`)))
  many[0] = place(markReadonly(X, true))
  expect(world.change('d', PERSON, { add: many })).toBe('done')
  expect(world.change('d', AGENT, { remove: [m(1)] })).toBe('done')
  const { definition } = world.at('d')
  expect(world.change('d', AGENT, adds(workspace('one more')))).toBe('too-many-members')
  const over = { ...definition, members: [...definition.members, definition.members[0]!] }
  expect(definitionProblem(over)?.reason).toContain('1 taken away that still keep')
})
