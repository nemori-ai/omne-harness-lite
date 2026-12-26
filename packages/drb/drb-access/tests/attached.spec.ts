import { describe, expect, it } from 'vitest'
import { TENANT, dir, role, world } from './fixtures/world.ts'

const SESSION = 'session-1'
const OTHER_SESSION = 'session-2'
const [SHOP, DOCS] = [dir('/work/shop'), dir('/work/docs')]

function sessionOf() {
  const w = world()
  for (const { identity } of [SHOP, DOCS]) w.ports.whole.add(identity)
  let keys = 0
  const read = async (session = SESSION) =>
    (await w.call('attached', { tenant: TENANT, session })).body.attached
  type Changes = 'attach' | 'detach' | 'make-main' | 'replace' | 'set-read-only'
  const change = async (name: Changes, what: object, more: object = {}) => {
    const { seen } = await read()
    const body = { tenant: TENANT, session: SESSION, controlId: `c${String((keys += 1))}` }
    const marks = name === 'attach' || name === 'replace' ? { readonly: false } : {}
    return w.call(name, { ...body, seen, what, ...marks, ...more })
  }
  const named = async () => {
    const made = await w.call('create', {
      tenant: TENANT,
      title: 'Site',
      purpose: '',
      scope: '',
      members: [
        { ref: SHOP, role: role('shop') },
        { ref: DOCS, role: role('docs') },
      ],
      request: 'site',
    })
    for (const session of [SESSION, OTHER_SESSION]) w.ports.selected.set(session, made.body.drb.id)
    return made.body.drb.id as string
  }
  return { ...w, read, change, named }
}

describe('what is attached to a session, for the row of the workspaces', () => {
  it('is nothing at first; one attached is the main one, and the answer has all the row draws', async () => {
    const w = sessionOf()
    expect(await w.read()).toEqual({
      seen: { kind: 'none', emptied: false },
      drb: null,
      places: [],
      held: [],
    })
    const place = {
      ref: SHOP,
      name: 'shop',
      main: true,
      readonly: false,
      writable: true,
      brought: null,
      standing: { state: 'usable', directory: '/work/shop' },
    }
    const answer = await w.change('attach', SHOP)
    expect(answer).toMatchObject({
      outcome: 'succeeded',
      body: {
        changed: true,
        along: [],
        unfinished: [],
        attached: { seen: { kind: 'resource', ref: SHOP }, drb: null, places: [place] },
      },
    })
    expect(await w.read()).toEqual(answer.body.attached)
  })

  it('takes a second one, for reading only when it says so, puts it first and takes it away', async () => {
    const w = sessionOf()
    await w.change('attach', SHOP)
    const two = await w.change('attach', DOCS, { readonly: true })
    expect(two.body.attached).toMatchObject({
      seen: { kind: 'drb', revision: 1 },
      drb: { title: 'shop、docs', named: false },
      places: [
        { name: 'shop', main: true, writable: true },
        { name: 'docs', main: false, readonly: true, writable: false },
      ],
    })
    const written = await w.change('set-read-only', DOCS, { readonly: false })
    expect(written.body.attached.places[1]).toMatchObject({ readonly: false, writable: true })
    const first = await w.change('make-main', DOCS)
    expect(first.body.attached.places.map((each: any) => each.name)).toEqual(['docs', 'shop'])
    const swapped = await w.change('replace', SHOP)
    expect(swapped.body.attached.places.map((each: any) => each.name)).toEqual(['shop', 'docs'])
    const one = await w.change('detach', DOCS)
    expect(one.body.attached.seen.kind).toBe('resource')
    const none = await w.change('detach', SHOP)
    expect(none.body.attached).toMatchObject({ seen: { kind: 'none', emptied: true }, places: [] })
  })

  it('says why one cannot be used, and which DRB brought it', async () => {
    const w = sessionOf()
    const inner = await w.make('Inner')
    const outer = await w.call('create', {
      tenant: TENANT,
      title: 'Outer',
      purpose: '',
      scope: '',
      members: [
        { ref: dir('/offline/x'), role: role('archive') },
        { ref: { kind: 'drb', identity: inner }, role: role('inner') },
      ],
      request: 'outer',
    })
    w.ports.selected.set(SESSION, outer.body.drb.id)
    const now = await w.read()
    expect(now.drb).toMatchObject({ title: 'Outer', named: true })
    expect(now.places[1]).toMatchObject({ name: 'drafts', brought: { drb: inner, title: 'Inner' } })
    expect((await w.change('detach', dir('/drafts'))).body).toMatchObject({
      code: 'inside-another',
      detail: { drb: inner },
    })
  })

  it('does nothing over something else than what was seen, and gives how it stands now', async () => {
    const w = sessionOf()
    const { seen } = await w.read()
    await w.change('attach', SHOP)
    const late = await w.change('attach', DOCS, { seen })
    expect(late).toEqual({
      outcome: 'conflict',
      body: { kind: 'changed', attached: await w.read() },
    })
  })

  it('asks which way first where others work with it too, and does the way that is given', async () => {
    const w = sessionOf()
    const drb = await w.named()
    const asked = await w.change('detach', DOCS)
    expect(asked).toEqual({
      outcome: 'conflict',
      body: { kind: 'shared', sessions: [OTHER_SESSION], attached: await w.read() },
    })
    const copied = await w.change('detach', DOCS, { way: 'copy' })
    expect(copied.body.attached.places.map((each: any) => each.name)).toEqual(['shop'])
    expect((await w.read(OTHER_SESSION)).places).toHaveLength(2)
    w.ports.selected.set(SESSION, drb as never)
    const together = await w.change('detach', DOCS, { way: 'together' })
    expect(together.body.along).toEqual([OTHER_SESSION])
    expect((await w.read(OTHER_SESSION)).places).toHaveLength(1)
  })

  it('gives a name to the one that is only for this session, once, and the same DRB is kept', async () => {
    const w = sessionOf()
    const body = { tenant: TENANT, session: SESSION, controlId: 'n1', revision: 1, title: 'Site' }
    expect(await w.call('name', body)).toMatchObject({
      outcome: 'conflict',
      body: { kind: 'changed', attached: { drb: null } },
    })
    await w.change('attach', SHOP)
    const { drb } = (await w.change('attach', DOCS)).body.attached
    const named = await w.call('name', { ...body, controlId: 'n2' })
    expect(named.body.attached.drb).toEqual({ drb: drb.drb, title: 'Site', named: true })
    expect(await w.call('name', { ...body, controlId: 'n2' })).toEqual(named)
    const late = await w.call('name', { ...body, controlId: 'n3', title: 'Other' })
    expect(late).toMatchObject({ outcome: 'conflict', body: { kind: 'changed' } })
  })

  it('says it is not known, and answers the same body again once the session answers', async () => {
    const w = sessionOf()
    await w.change('attach', SHOP)
    const { seen } = await w.read()
    w.ports.answers.select = { kind: 'unknown' }
    const body = { controlId: 'k', seen }
    expect(await w.change('attach', DOCS, body)).toEqual({ outcome: 'unknown' })
    w.ports.answers.select = { kind: 'done' }
    const again = await w.change('attach', DOCS, body)
    expect(again.body.attached.places).toHaveLength(2)
  })

  it('gives what keeps it from writing, lets go of the marks the person saw, and says which stays', async () => {
    const w = sessionOf()
    const kept = (mark: string, name: string) => ({
      mark,
      name,
      directories: ['/work/shop'],
      attached: false,
    })
    const [seen, later] = [kept('drb_9/m1#2', 'shop'), kept('drb_9/m1#4', 'shop again')]
    w.ports.marks.set(SESSION, [seen, later])
    expect((await w.read()).held).toEqual([seen, later])
    const { body } = await w.change('attach', SHOP, { frees: [seen.mark] })
    expect(body.freed).toEqual(['shop'])
    expect(body.still).toEqual([{ place: 'shop', mark: later.mark, marked: later.name }])
    expect(body.attached.held).toEqual([later])
    const drb = await w.named()
    w.ports.selected.set(SESSION, null)
    const use = { tenant: TENANT, session: SESSION, drb, controlId: 'u', frees: [later.mark] }
    expect((await w.call('use', use)).outcome).toBe('succeeded')
    expect((await w.read()).held).toEqual([])
    w.ports.marks.set(SESSION, [seen])
    const leave = { tenant: TENANT, session: SESSION, controlId: 'l', frees: [seen.mark] }
    expect((await w.call('leave', leave)).outcome).toBe('succeeded')
    expect((await w.read()).held).toEqual([])
  })

  it('has succeeded though how it stands since cannot be read', async () => {
    const w = sessionOf()
    const { attached } = w.services
    w.state.faces = {
      ...w.services,
      attached: { ...attached, read: async () => Promise.reject(new Error('away')) },
    }
    const answer = await w.call('attach', {
      tenant: TENANT,
      session: SESSION,
      controlId: 'c',
      seen: { kind: 'none', emptied: false },
      what: SHOP,
      readonly: false,
    })
    expect(answer).toMatchObject({ outcome: 'succeeded', body: { changed: true, attached: null } })
  })
})

describe('the DRB of a session that is still to be created', () => {
  const asked = (places: readonly object[], createCallId = 'c1') => ({
    tenant: TENANT,
    createCallId,
    places: places.map(what => ({ what, readonly: false })),
  })

  it('is made for the session the same create call will make, once for one call', async () => {
    const w = world()
    const body = asked([SHOP, DOCS])
    body.places[1]!.readonly = true
    const made = await w.call('for-new-session', body)
    expect(made).toEqual({ outcome: 'succeeded', body: { drb: expect.any(String) as string } })
    expect(await w.call('for-new-session', body)).toEqual({ ...made, outcome: 'no-change' })
    const { drb } = (await w.call('show', { tenant: TENANT, drb: made.body.drb })).body
    expect(drb.definition).toMatchObject({
      onlyFor: `session of c1 for ${TENANT}`,
      members: [{ ref: SHOP }, { ref: { ...DOCS, scope: { readonly: true } } }],
    })
  })

  it('says which places keep it from being made and why; refused as a whole, it names none', async () => {
    const w = world()
    const refused = await w.call('for-new-session', asked([dir('/hidden'), SHOP]))
    expect(refused).toMatchObject({
      outcome: 'invalid',
      body: { code: 'places-refused', places: [{ at: 0, code: 'member-not-found' }] },
    })
    expect(refused.body).not.toHaveProperty('detail')
    await w.call('for-new-session', asked([SHOP, DOCS]))
    const other = await w.call('for-new-session', asked([DOCS]))
    expect(other).toMatchObject({ outcome: 'invalid', body: { code: 'request-conflict' } })
    expect(other.body).not.toHaveProperty('places')
  })
})
