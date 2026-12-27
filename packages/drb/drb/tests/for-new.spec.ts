import { describe, expect, it, onTestFinished } from 'vitest'
import {
  markReadonly,
  type AttachAnother,
  type DrbId,
  type MemberId,
  type ResourceKind,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import { directoryKind } from '../src/testing/index.ts'
import { ASKER, codeOf, dir, inner, PERSON, role, TENANT, valueOf, world } from './world.ts'

const NEW = 'session-new'
const [SHOP, DOCS] = [dir('/work/shop'), dir('/work/docs')]
const SYSTEM = { kind: 'system', component: 'drb.idle-check' } as const

const silent: ResourceKind = {
  ...directoryKind(),
  contributes: () => Promise.reject(new Error('away')),
}
const away = new Set<string>()
const workspace: ResourceKind = {
  ...directoryKind(new Set(['/hidden'])),
  contributes: async (ref, asker) =>
    ref.identity.startsWith('/offline') || away.has(ref.identity)
      ? { roots: [], layer: [] }
      : directoryKind().contributes(ref, asker),
}

function starting() {
  const w = world([], { kinds: { silent, workspace } })
  w.ports.gone.add(NEW)
  const forNew = (places: readonly ResourceRef[], request = 'k1', session = NEW) =>
    w.services.attached.forNew(ASKER, PERSON, session, { places, request })
  const listed = async () => {
    const query = { state: 'open', text: '', limit: 10, unnamed: true } as const
    const { drbs, unnamed } = valueOf(await w.services.manage.list(ASKER, query))
    return [...drbs.map(each => each.id), unnamed]
  }
  const drbOf = async (id: string) => {
    const read = await w.store.get(TENANT, id as never)
    if (read.kind !== 'read' || read.value === null) throw new Error('it is not there')
    return read.value
  }
  const idle = async () => valueOf(await w.services.close.idle(ASKER, SYSTEM))
  return { ...w, forNew, listed, drbOf, idle }
}
const placesRefused = (outcome: Awaited<ReturnType<ReturnType<typeof starting>['forNew']>>) => {
  const value = valueOf(outcome)
  return value.kind === 'nothing-made' ? value.places : value.kind
}
const madeOf = (outcome: Parameters<typeof placesRefused>[0]) => {
  const value = valueOf(outcome)
  if (value.kind === 'nothing-made') throw new Error(JSON.stringify(value))
  return value
}

describe('the DRB of a session that is still to be created', () => {
  it('has the places in their order with their marks, is only for that session, and nobody is asked to select it', async () => {
    const w = starting()
    const { drb, kind } = madeOf(await w.forNew([SHOP, markReadonly(DOCS, true)]))
    expect(kind).toBe('made')
    const made = await w.drbOf(drb)
    expect(made.definition).toMatchObject({ title: '', onlyFor: NEW, revision: 1 })
    expect(made.definition.members).toMatchObject([
      { ref: SHOP, role: { name: 'shop' }, directory: true },
      { ref: markReadonly(DOCS, true), role: { name: 'docs' }, directory: true },
    ])
    expect(made.createdBy).toEqual(PERSON)
    expect(w.ports.selecting).toEqual([])
    expect(await w.services.outbox.pending(TENANT)).toEqual({ kind: 'read', value: [] })
  })

  it('is one for one key; the key with other places is refused, and another key makes another', async () => {
    const w = starting()
    const first = madeOf(await w.forNew([SHOP, DOCS]))
    expect(valueOf(await w.forNew([SHOP, DOCS]))).toEqual({
      kind: 'recalled',
      drb: first.drb,
    })
    expect(codeOf(await w.forNew([DOCS, SHOP]))).toBe('request-conflict')
    expect(madeOf(await w.forNew([SHOP, DOCS], 'k2', 'session-2')).drb).not.toBe(first.drb)
  })

  it('is the same one for the key although a place cannot be used any more', async () => {
    const w = starting()
    const { drb } = madeOf(await w.forNew([SHOP, DOCS]))
    away.add(DOCS.identity)
    onTestFinished(() => away.clear())
    expect(madeOf(await w.forNew([SHOP, DOCS]))).toEqual({ kind: 'recalled', drb })
    expect(placesRefused(await w.forNew([SHOP, DOCS], 'k2'))).toMatchObject([{ at: 1 }])
  })

  it('is not made when one place cannot be used: each is named by its place in the list with why, and the key stays free', async () => {
    const w = starting()
    const outcome = await w.forNew([dir('/hidden'), SHOP, dir('/offline/x')])
    expect(placesRefused(outcome)).toEqual([
      expect.objectContaining({ at: 0, code: 'member-not-found' }),
      expect.objectContaining({
        at: 2,
        code: 'cannot-be-used',
        reason: expect.stringContaining('the disk is away') as string,
        next: expect.any(String) as string,
      }),
    ])
    expect(await w.listed()).toEqual([0])
    expect(madeOf(await w.forNew([SHOP])).kind).toBe('made')
  })

  it('is not made while one cannot be told, and says which', async () => {
    const w = starting()
    const outcome = await w.forNew([SHOP, { kind: 'silent', identity: '/x' }])
    expect(placesRefused(outcome)).toEqual([
      expect.objectContaining({ at: 1, code: 'cannot-be-told' }),
    ])
    expect(await w.listed()).toEqual([0])
  })

  it('takes a place given twice once, refuses one marked two ways, and refuses an empty list', async () => {
    const w = starting()
    const { drb } = madeOf(await w.forNew([SHOP, DOCS, SHOP]))
    expect((await w.drbOf(drb)).definition.members.map(each => each.ref)).toEqual([SHOP, DOCS])
    expect(placesRefused(await w.forNew([SHOP, markReadonly(SHOP, true)], 'k2'))).toEqual([
      expect.objectContaining({ at: 1, code: 'attached-otherwise' }),
    ])
    expect(codeOf(await w.forNew([], 'k3'))).toBe('nothing-to-attach')
  })

  it('holds a named DRB whole, and that one keeps its own places', async () => {
    const w = starting()
    const site = await w.make('Site', [['docs', DOCS]])
    const { drb } = madeOf(await w.forNew([SHOP, inner(site)]))
    expect((await w.drbOf(drb)).definition.members.map(each => each.ref)).toEqual([
      SHOP,
      inner(site),
    ])
  })

  it('sleeps unlisted when its session is never created, and one that comes late still selects it and wakes it', async () => {
    const w = starting()
    const { drb } = madeOf(await w.forNew([SHOP, DOCS]))
    expect((await w.idle()).slept).toEqual([drb])
    expect((await w.drbOf(drb)).life).toEqual({ state: 'open', sleep: 'sleeping', unused: true })
    expect(await w.listed()).toEqual([0])
    w.ports.gone.delete(NEW)
    w.ports.selected.set(NEW, drb)
    valueOf(await w.services.use.moved(ASKER, SYSTEM, NEW, drb))
    expect((await w.drbOf(drb)).life).toEqual({ state: 'open', sleep: 'awake' })
    expect(await w.listed()).toEqual([drb, 0])
  })
})

describe('another DRB like one that is there, only for a session that is still to be created', () => {
  const COPY = dir('/copies/1/shop')
  const path = (...ids: string[]) => ids as MemberId[]
  const MAIL = { kind: 'silent', identity: 'inbox' }
  async function having() {
    const w = starting()
    const site = await w.make('Site', [
      ['the mail', MAIL],
      ['the docs', markReadonly(DOCS, true)],
    ])
    const from = await w.make('Work', [
      ['the shop', SHOP],
      ['the site', inner(site)],
      ['away', dir('/offline/x')],
    ])
    const another = (input: Partial<AttachAnother> = {}) =>
      w.services.attached.another(ASKER, PERSON, NEW, {
        from,
        put: [{ at: path('m1'), ref: COPY }],
        leave: [path('m3')],
        request: 'k1',
        ...input,
      })
    const madeBy = async (input?: Partial<AttachAnother>) => {
      const { drb } = valueOf(await another(input))
      return w.drbOf(drb)
    }
    return { ...w, site, from, another, madeBy }
  }

  it('says what the other says, with each member and its role as they were but for the ones named; the other stays as it is', async () => {
    const w = await having()
    const before = await w.drbOf(w.from)
    const made = await w.madeBy()
    expect(made).toMatchObject({
      definition: { title: '', onlyFor: NEW, purpose: 'for Work', revision: 1 },
      derivedFrom: { drb: w.from, revision: 1 },
      createdBy: PERSON,
    })
    expect(made.definition.members).toEqual([
      { id: 'm1', ref: COPY, role: role('the shop'), directory: true },
      { id: 'm2', ref: inner(w.site), role: role('the site') },
    ])
    expect(await w.drbOf(w.from)).toEqual(before)
    expect(w.ports.selecting).toEqual([])
    expect(await w.services.outbox.pending(TENANT)).toEqual({ kind: 'read', value: [] })
  })

  it('writes out a DRB in it that has one of them, and keeps for reading only what was', async () => {
    const w = await having()
    const docs = dir('/copies/1/docs')
    const made = await w.madeBy({ put: [{ at: path('m2', 'm2'), ref: docs }], leave: [] })
    expect(made.definition.members).toMatchObject([
      { ref: SHOP },
      { ref: MAIL, role: role('the mail') },
      { ref: markReadonly(docs, true), role: role('the docs'), mark: { no: 1 } },
      { ref: dir('/offline/x'), role: role('away') },
    ])
  })

  it('is one for one key whatever becomes of the other, and the key for something else is refused', async () => {
    const w = await having()
    const { drb } = valueOf(await w.another())
    const { basis } = valueOf(await w.services.close.impact(ASKER, w.from, 'release'))
    valueOf(await w.services.close.release(ASKER, PERSON, w.from, basis))
    expect(valueOf(await w.another())).toEqual({ kind: 'recalled', drb })
    expect(codeOf(await w.another({ leave: [] }))).toBe('request-conflict')
    expect(codeOf(await w.another({ request: 'k2' }))).toBe('released')
    expect(codeOf(await w.another({ put: [], leave: [], request: 'k3' }))).toBe('released')
  })

  it('is not made when a path names no member, when what is put in is not there, or when the other is not', async () => {
    const w = await having()
    const absent = 'drb_99999999' as DrbId
    expect(codeOf(await w.another({ leave: [path('m9')] }))).toBe('member-not-found')
    const put = [{ at: path('m1'), ref: dir('/hidden') }]
    expect(codeOf(await w.another({ put }))).toBe('member-not-found')
    expect(codeOf(await w.another({ from: absent }))).toBe('not-found')
    expect(await w.listed()).toEqual([w.from, w.site, 0])
  })
})
