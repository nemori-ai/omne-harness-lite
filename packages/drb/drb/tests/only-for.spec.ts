import { describe, expect, it } from 'vitest'
import type { Actor, DrbId } from '@omne-harness/drb-contract'
import { storeOnlyFor } from '../src/testing/index.ts'
import { AGENT, ASKER, codeOf, dir, inner, PERSON, role, TENANT, valueOf, world } from './world.ts'

const OTHER_AGENT: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-2' }
const ID = 'drb_onlyforone' as DrbId

type World = ReturnType<typeof world>
const onlyFor = (w: World) =>
  storeOnlyFor(w.store, TENANT, ID, 'session-1', [
    { ref: dir('/site'), role: role('site') },
    { ref: dir('/docs'), role: role('docs') },
  ])
const list = async (w: World, more: { state?: 'open' | 'released'; unnamed?: true } = {}) => {
  const query = { state: 'open', text: '', limit: 10, ...more } as const
  const { drbs, unnamed } = valueOf(await w.services.manage.list(ASKER, query))
  return { drbs: drbs.map(each => each.id), unnamed }
}
const adjust = (w: World, by: Actor, change: object, revision = 1) =>
  w.services.manage.adjust(ASKER, by, ID, revision, change)

describe('a DRB only for one session', () => {
  it('is left out of a list that says how many it left out, given when asked for, and seen by its identity', async () => {
    const w = world()
    const site = await w.make('Site', [])
    await onlyFor(w)
    expect(await list(w)).toEqual({ drbs: [site], unnamed: 1 })
    expect(await list(w, { unnamed: true })).toEqual({ drbs: [site, ID], unnamed: 0 })
    const shown = valueOf(await w.services.manage.show(ASKER, ID))
    expect(shown.drb.definition).toMatchObject({ title: '', onlyFor: 'session-1' })
  })

  it('is changed by the person and the agent of its session, and refused to the agent of another, which is told to derive', async () => {
    const w = world()
    await onlyFor(w)
    const purpose = { purpose: 'x' }
    const refused = await adjust(w, OTHER_AGENT, purpose)
    expect(refused).toMatchObject({
      kind: 'refused',
      refusal: { code: 'only-for-another', next: expect.stringContaining('derive') as string },
    })
    expect((await adjust(w, AGENT, purpose)).kind).toBe('done')
    expect((await adjust(w, PERSON, purpose, 2)).kind).toBe('done')
    const { basis } = valueOf(await w.services.close.impact(ASKER, ID, 'release'))
    expect(codeOf(await w.services.close.release(ASKER, OTHER_AGENT, ID, basis))).toBe(
      'only-for-another',
    )
    expect(codeOf(await w.services.close.delete(ASKER, OTHER_AGENT, ID, basis))).toBe(
      'only-for-another',
    )
    expect(valueOf(await w.services.manage.show(ASKER, ID)).standing).toBe('awake')
  })

  it('given a title is an ordinary one: listed, changed by any agent, held by another DRB', async () => {
    const w = world()
    const site = await w.make('Site', [])
    await onlyFor(w)
    const before = valueOf(await w.services.manage.show(ASKER, ID)).drb
    const add = [{ ref: inner(ID), role: role('inner') }]
    expect(codeOf(await w.services.manage.adjust(ASKER, AGENT, site, 1, { add }))).toBe(
      'unnamed-member',
    )
    const { drb } = valueOf(await adjust(w, AGENT, { title: 'Both' }))
    const { onlyFor: _onlyFor, ...rest } = before.definition
    expect(drb).toEqual({
      ...before,
      definition: { ...rest, title: 'Both', revision: 2 },
      changed: { at: drb.updatedAt, by: AGENT },
      updatedAt: drb.updatedAt,
    })
    expect(await list(w)).toEqual({ drbs: [ID, site], unnamed: 0 })
    expect((await adjust(w, OTHER_AGENT, { purpose: 'x' }, 2)).kind).toBe('done')
    expect((await w.services.manage.adjust(ASKER, AGENT, site, 1, { add })).kind).toBe('done')
    const history = valueOf(await w.services.manage.history(ASKER, ID, 0, 10))
    expect(history.map(({ what, by }) => [what.kind, by])).toEqual([
      ['created', PERSON],
      ['adjusted', AGENT],
      ['adjusted', OTHER_AGENT],
    ])
  })

  it('is no member of a DRB made with it or derived from it whole', async () => {
    const w = world()
    await onlyFor(w)
    const text = { title: 'Outer', purpose: '', scope: '' }
    const members = [{ ref: inner(ID), role: role('inner') }]
    const made = await w.services.manage.create(ASKER, AGENT, { ...text, members, request: 'r1' })
    expect(codeOf(made)).toBe('unnamed-member')
    const from = { ...text, from: ID, keep: [], add: [], request: 'r2' }
    const whole = await w.services.manage.derive(ASKER, AGENT, { ...from, reference: true })
    expect(codeOf(whole)).toBe('unnamed-member')
    const keep = [{ member: 'm2' as never }]
    const copy = { ...from, keep, reference: false, request: 'r3' }
    const own = valueOf(await w.services.manage.derive(ASKER, OTHER_AGENT, copy)).drb.definition
    expect([own.title, own.onlyFor, own.members.map(each => each.role.name)]).toEqual([
      'Outer',
      undefined,
      ['docs'],
    ])
  })

  it('is not listed once released, asked for or not, and keeps for whom it was until it is deleted', async () => {
    const w = world()
    await onlyFor(w)
    const { basis } = valueOf(await w.services.close.impact(ASKER, ID, 'release'))
    valueOf(await w.services.close.release(ASKER, PERSON, ID, basis))
    for (const unnamed of [{}, { unnamed: true }] as const)
      expect(await list(w, { state: 'released', ...unnamed })).toEqual({ drbs: [], unnamed: 0 })
    expect(valueOf(await w.services.manage.show(ASKER, ID)).drb.definition.onlyFor).toBe(
      'session-1',
    )
    const gone = valueOf(await w.services.close.delete(ASKER, PERSON, ID, '')).drb
    expect([gone.definition.title, gone.definition.onlyFor]).toEqual(['', undefined])
  })
})
