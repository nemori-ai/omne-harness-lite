import { describe, expect, it } from 'vitest'
import {
  markReadonly,
  type Actor,
  type AttachAdjust,
  type AttachMake,
  type DrbId,
  type MemberId,
  type NamedChange,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import { directoryKind, storeOnlyFor } from '../src/testing/index.ts'
import { AGENT, ASKER, codeOf, dir, inner, PERSON, role, TENANT, valueOf, world } from './world.ts'

const HERE = 'session-1'
const THERE = 'session-2'
const PLACES = ['/a', '/b', '/c', '/d']
const [A, B, C, D] = [dir('/a'), dir('/b'), dir('/c'), dir('/d')]
const NOTE = { kind: 'note', identity: 'n' }

function several(hidden: readonly string[] = []) {
  const { directory: _directory, ...plain } = directoryKind()
  const note = { ...plain, contributes: async () => ({ roots: [], layer: [] }) }
  const w = world(hidden, { kinds: { note } })
  for (const whole of PLACES) w.ports.whole.add(whole)
  let keys = 0
  const key = () => `r${String((keys += 1))}`
  const read = async (session = HERE) => valueOf(await w.services.attached.read(ASKER, session))
  const shown = async (session = HERE) =>
    (await read(session)).places
      .map(({ ref, readonly }) => `${ref.identity}${readonly ? ' (read)' : ''}`)
      .join(' ')
  const held = async (session = HERE) => {
    const { drb } = await read(session)
    const kept = drb === null ? null : await w.store.get(TENANT, drb.drb)
    return kept?.kind === 'read' ? kept.value : null
  }
  const adjust = (change: NamedChange, more: Partial<AttachAdjust> = {}, by: Actor = AGENT) =>
    w.services.attached.adjust(ASKER, by, HERE, { change, request: key(), ...more })
  const attach = (input: Partial<AttachMake>, by: Actor = AGENT) =>
    w.services.attached.make(ASKER, by, HERE, {
      purpose: '',
      scope: '',
      add: [],
      request: key(),
      ...input,
    })
  const only = async (session: string, ...members: readonly (readonly [string, ResourceRef])[]) => {
    const placed = members.map(([name, ref]) => ({
      ref,
      role: role(name),
      directory: true as const,
    }))
    const { id } = await storeOnlyFor(w.store, TENANT, 'drb_only0001' as DrbId, session, placed)
    return id
  }
  return { ...w, read, shown, held, adjust, attach, only }
}

describe('several changes in one of what is attached', () => {
  it('names a member by its role or its id, and does them all at one revision', async () => {
    const w = several()
    const drb = await w.only(HERE, ['a', A], ['b', B])
    w.ports.selected.set(HERE, drb)
    const change = {
      add: [{ ref: C, role: role('c'), at: 0 }],
      readonly: [{ id: 'b', readonly: true }],
      roles: [{ id: 'm1', role: role('shop') }],
    }
    expect(valueOf(await w.adjust(change))).toMatchObject({ changed: true, stands: null })
    expect(await w.shown()).toBe('/c /a /b (read)')
    expect((await w.held())?.definition.revision).toBe(2)
    expect((await w.read()).places.map(each => each.role.name)).toEqual(['c', 'shop', 'b'])
  })

  it('puts one selected by itself into a DRB for this session, first, and back when it is left alone', async () => {
    const w = several()
    w.ports.resources.set(HERE, A)
    valueOf(await w.adjust({ add: [{ ref: B, role: role('b') }] }))
    expect([await w.shown(), (await w.held())?.definition.onlyFor]).toEqual(['/a /b', HERE])
    valueOf(await w.adjust({ remove: ['b'] }))
    expect([await w.shown(), (await w.read()).seen.kind]).toEqual(['/a', 'resource'])
    valueOf(await w.adjust({ readonly: [{ id: 'a', readonly: true }] }))
    expect([await w.shown(), (await w.read()).seen.kind]).toEqual(['/a (read)', 'drb'])
    valueOf(await w.adjust({ remove: ['a'] }))
    expect((await w.read()).seen).toEqual({ kind: 'none', emptied: true })
  })

  it('copies one that others work with first, unless they only get one more', async () => {
    const w = several()
    const drb = await w.only(HERE, ['a', A], ['b', B])
    for (const session of [HERE, THERE]) w.ports.selected.set(session, drb)
    valueOf(await w.adjust({ add: [{ ref: C, role: role('c') }] }))
    expect([await w.shown(), await w.shown(THERE)]).toEqual(['/a /b /c', '/a /b /c'])
    valueOf(await w.adjust({ remove: ['a'], add: [{ ref: D, role: role('d') }] }))
    expect([await w.shown(), await w.shown(THERE)]).toEqual(['/b /c /d', '/a /b /c'])
  })

  it('changes one with a name for all who use it, and says who they are', async () => {
    const w = several()
    const drb = await w.make('Site', [
      ['a', A],
      ['b', B],
    ])
    for (const session of [HERE, THERE]) w.ports.selected.set(session, drb)
    const done = valueOf(await w.adjust({ remove: ['b'] }))
    expect(done.along).toEqual([THERE])
    expect([await w.shown(), await w.shown(THERE)]).toEqual(['/a', '/a'])
  })

  it('holds what is no directory too, and does nothing twice', async () => {
    const w = several()
    w.ports.resources.set(HERE, A)
    valueOf(await w.adjust({ add: [{ ref: NOTE, role: role('notes') }] }))
    expect((await w.held())?.definition.members.map(each => each.role.name)).toEqual(['a', 'notes'])
    for (const change of [{ add: [{ ref: A, role: role('again') }] }, {}])
      expect(valueOf(await w.adjust(change)).changed).toBe(false)
    const marked = { ref: markReadonly(A, true), role: role('again') }
    expect(codeOf(await w.adjust({ add: [marked] }))).toBe('attached-otherwise')
  })

  it('takes one out and puts it in again another way in one, as a person may; from an agent it stays for reading only', async () => {
    const w = several()
    w.ports.selected.set(HERE, await w.only(HERE, ['a', A], ['b', markReadonly(B, true)]))
    const swap = { remove: ['b'], add: [{ ref: B, role: role('b') }] }
    valueOf(await w.adjust(swap))
    expect(await w.shown()).toBe('/a /b (read)')
    valueOf(await w.adjust(swap, {}, PERSON))
    expect(await w.shown()).toBe('/a /b')
  })

  it('gives a name in a call of its own while others work with it, and the DRB stays the same', async () => {
    const w = several()
    const drb = await w.only(HERE, ['a', A], ['b', B])
    for (const session of [HERE, THERE]) w.ports.selected.set(session, drb)
    expect(codeOf(await w.adjust({ title: 'Site', remove: ['a'] }))).toBe('name-it-apart')
    valueOf(await w.adjust({ title: 'Site' }))
    expect(await w.held()).toMatchObject({ id: drb, definition: { title: 'Site', revision: 2 } })
    expect((await w.held())?.definition.onlyFor).toBeUndefined()
    expect((await w.read()).drb).toEqual({ drb, title: 'Site', named: true })
  })

  it('stays a DRB when it is given a name, though one place alone is left in it', async () => {
    const w = several()
    w.ports.selected.set(HERE, await w.only(HERE, ['a', A], ['b', B]))
    valueOf(await w.adjust({ title: 'Site', remove: ['b'] }))
    expect((await w.read()).drb).toMatchObject({ title: 'Site', named: true })
  })

  it.each<[string, NamedChange, string]>([
    ['a name nobody has', { remove: ['z'] }, 'unknown-member'],
    ['a role two of them have', { remove: ['twin'] }, 'unknown-member'],
    ['one that a DRB inside brings', { remove: ['c'] }, 'inside-another'],
    [
      'one that cannot be seen',
      { add: [{ ref: dir('/hidden'), role: role('h') }] },
      'member-not-found',
    ],
  ])('refuses %s, and changes nothing', async (_what, change, code) => {
    const w = several(['/hidden'])
    const nested = await w.make('Inner', [['c', C]])
    const outer = await w.make('Outer', [
      ['twin', A],
      ['twin', B],
      ['inner', inner(nested)],
    ])
    w.ports.selected.set(HERE, outer)
    expect(codeOf(await w.adjust(change))).toBe(code)
    expect((await w.held())?.definition.revision).toBe(1)
  })

  it('is refused where nothing is held to change, and over a revision that is not there any more', async () => {
    const w = several()
    expect(codeOf(await w.adjust({ purpose: 'x' }))).toBe('not-attached')
    expect(codeOf(await w.adjust({ remove: ['a'] }))).toBe('not-attached')
    w.ports.selected.set(HERE, await w.only(HERE, ['a', A], ['b', B]))
    expect(codeOf(await w.adjust({ remove: ['a'] }, { revision: 7 }))).toBe('changed-since')
  })

  it('answers the same key the same again, and does it once', async () => {
    const w = several()
    w.ports.selected.set(HERE, await w.only(HERE, ['a', A], ['b', B]))
    const ask = () => w.adjust({ add: [{ ref: C, role: role('c') }] }, { request: 'key' })
    const first = await ask()
    expect(await ask()).toEqual(first)
    expect((await w.held())?.definition.revision).toBe(2)
  })
})

describe('several attached at once without a DRB of a name', () => {
  const ADD = [
    { ref: B, role: role('b') },
    { ref: markReadonly(C, true), role: role('c') },
  ]

  it('come after the one selected by itself, in a DRB for this session alone', async () => {
    const w = several()
    w.ports.resources.set(HERE, A)
    valueOf(await w.attach({ purpose: 'compare', add: ADD }))
    expect(await w.shown()).toBe('/a /b /c (read)')
    expect((await w.held())?.definition).toMatchObject({ onlyFor: HERE, purpose: 'compare' })
  })

  it('are selected by themselves when it is one whole place and nothing else is there', async () => {
    const w = several()
    valueOf(await w.attach({ add: [{ ref: B, role: role('b') }] }))
    expect((await w.read()).seen).toEqual({ kind: 'resource', ref: B })
  })

  it('are refused to a session that has a DRB, which adjust adds to; a copy of a DRB takes the place of one that is not its own', async () => {
    const w = several()
    const named = await w.make('Site', [
      ['a', A],
      ['b', B],
    ])
    w.ports.selected.set(HERE, named)
    expect(codeOf(await w.attach({ add: ADD }))).toBe('already-attached')
    const derive = { from: named, keep: [{ member: 'm2' as MemberId }], reference: false }
    valueOf(await w.attach({ derive, add: [{ ref: D, role: role('d') }] }))
    expect(await w.shown()).toBe('/b /d')
    expect(await w.held()).toMatchObject({ derivedFrom: { drb: named, revision: 1 } })
    expect(codeOf(await w.attach({ derive }))).toBe('already-attached')
  })

  it('leave nothing behind when one of them cannot be had', async () => {
    const w = several(['/hidden'])
    const before = w.store.stored(TENANT)
    const add = [...ADD, { ref: dir('/hidden'), role: role('h') }]
    expect(codeOf(await w.attach({ add }))).toBe('member-not-found')
    expect(w.store.stored(TENANT)).toEqual(before)
  })

  it('keep a mark for reading only that an agent copies as another one, which is not there when it is left out', async () => {
    const w = several()
    const named = await w.make('Site', [['a', markReadonly(A, true)]])
    const keep = [{ member: 'm1' as MemberId, ref: A }]
    const bare = { from: named, keep, reference: false }
    const same = { from: named, keep: [{ member: 'm1' as MemberId }], reference: false }
    valueOf(await w.attach({ derive: same }))
    expect(await w.shown()).toBe('/a (read)')
    expect((await w.held())?.definition.members[0]?.mark).toEqual({ no: 1, lets: [] })
    // It never worked with the DRB that marks it, so nothing keeps it from writing there.
    const other = several()
    other.ports.selected.set(HERE, null)
    await other.make('Site', [['a', markReadonly(A, true)]])
    valueOf(await other.attach({ derive: { ...bare, from: named } }))
    expect(await other.shown()).toBe('/a')
  })
})

describe('a member written or called by what it is known as', () => {
  const CODE = 'member-not-found'
  const known = (path: string) => dir(`~${path}`)

  it('is kept by its reference, whichever way it came in, and is the same one written either way', async () => {
    const w = several()
    w.ports.resources.set(HERE, A)
    valueOf(await w.adjust({ add: [{ ref: known('/b'), role: role('b') }] }))
    expect((await w.held())?.definition.members.map(({ ref }) => ref)).toEqual([A, B])
    const again = await w.adjust({ add: [{ ref: known('/b'), role: role('b2') }] })
    expect(valueOf(again)).toMatchObject({ changed: false })
    const made = await w.make('project', [['c', known('/c')]])
    expect(await w.make('project', [['c', known('/c')]])).toBe(made)
    const kept = await w.store.get(TENANT, made)
    expect(kept.kind === 'read' && kept.value?.definition.members[0]?.ref).toEqual(C)
    const derived = await w.services.manage.derive(ASKER, AGENT, {
      from: made,
      title: 'copy',
      purpose: '',
      scope: '',
      request: 'copy',
      reference: false,
      keep: [{ member: 'm1' as MemberId, ref: known('/d') }],
      add: [{ ref: known('/a'), role: role('a') }],
    })
    expect(valueOf(derived).drb.definition.members.map(({ ref }) => ref)).toEqual([D, A])
  })

  it('that names nothing changes nothing, and says what its kind says to give', async () => {
    const w = several(['/gone'])
    w.ports.resources.set(HERE, A)
    const answer = await w.adjust({ add: [{ ref: known('/gone'), role: role('g') }] })
    expect(answer).toMatchObject({ refusal: { code: CODE, next: 'give one that is there' } })
    expect(await w.shown()).toBe('/a')
  })

  it('is one attached already, called by the directory it gives', async () => {
    const w = several()
    w.ports.selected.set(HERE, await w.only(HERE, ['a', A], ['b', B], ['c', C]))
    const change = {
      remove: ['/c/'],
      readonly: [{ id: '/b', readonly: true }],
      move: [{ id: '/b', to: 0 }],
      roles: [{ id: '/a', role: role('shop') }],
    }
    valueOf(await w.adjust(change))
    expect(await w.shown()).toBe('/b (read) /a')
    expect((await w.read()).places.map(each => each.role.name)).toEqual(['b', 'shop'])
    expect(codeOf(await w.adjust({ remove: ['/c'] }))).toBe('unknown-member')
  })

  it('in a DRB inside is changed there, called by its directory as by its role', async () => {
    const w = several()
    const named = await w.make('project', [['b', B]])
    w.ports.selected.set(HERE, await w.only(HERE, ['a', A], ['p', inner(named)]))
    const byRole = await w.adjust({ remove: ['b'] })
    expect(await w.adjust({ remove: ['/b'] })).toEqual(byRole)
    expect(byRole.kind).toBe('refused')
  })

  it('of a DRB that is not attached is called by its directory too, and a role comes before one', async () => {
    const w = several()
    const drb = await w.make('project', [
      ['a', A],
      ['/a', B],
      ['c', C],
    ])
    const adjust = (revision: number, change: NamedChange) =>
      w.services.manage.adjust(ASKER, AGENT, drb, revision, change)
    const first = valueOf(await adjust(1, { remove: ['/a', '/c'] }))
    expect(first.drb.definition.members.map(({ ref }) => ref)).toEqual([A])
  })
})
