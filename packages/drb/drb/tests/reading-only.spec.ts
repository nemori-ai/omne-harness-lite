import { describe, expect, it } from 'vitest'
import {
  markReadonly,
  readsOnly,
  type Actor,
  type AttachOperation,
  type DrbId,
} from '@omne-harness/drb-contract'
import { AGENT, ASKER, codeOf, dir, inner, PERSON, role, TENANT, valueOf, world } from './world.ts'

const HERE = 'session-1'
const THERE = 'session-2'
const REF = markReadonly(dir('/srv/ref'), true)
const FREE = dir('/srv/ref')
const APP = dir('/app')
const NO = 'only-a-person'

/** A session of an agent with `/app` to write and `/ref` for reading only, in a DRB people named. */
async function referring(extra: readonly (readonly [string, ReturnType<typeof dir>])[] = []) {
  const w = world()
  for (const whole of ['/app', '/srv/ref', '/srv/ref/src', '/srv']) w.ports.whole.add(whole)
  const id = await w.make('Site', [['app', APP], ['ref', REF], ...extra])
  valueOf(await w.services.use.use(ASKER, PERSON, HERE, id, 'use'))
  let keys = 0
  const change = async (operation: AttachOperation, by: Actor = AGENT) => {
    const { seen } = valueOf(await w.services.attached.read(ASKER, HERE))
    keys += 1
    const input = { operation, seen, request: `r${String(keys)}` }
    return w.services.attached.change(ASKER, by, HERE, input)
  }
  const shown = async () =>
    valueOf(await w.services.attached.read(ASKER, HERE)).places.map(
      ({ ref }) => `${ref.identity}${readsOnly(ref) ? ' (read)' : ''}`,
    )
  const kept = async (session = HERE) => {
    const read = await w.store.kept(TENANT, session)
    return read.kind === 'read' ? read.value.map(each => [each.ref.identity, each.directory]) : []
  }
  const adjust = async (change: object, by: Actor = AGENT, on: DrbId = id) => {
    const at = await w.store.get(TENANT, on)
    const revision = at.kind === 'read' ? (at.value?.definition.revision ?? 0) : 0
    return w.services.manage.adjust(ASKER, by, on, revision, change)
  }
  return { ...w, id, change, shown, kept, adjust }
}

describe('a place for reading only, and an agent that would write in it', () => {
  it('can be made so by the agent and taken away, and only a person lets it be written again', async () => {
    const w = await referring()
    valueOf(await w.change({ kind: 'set-readonly', what: APP, readonly: true }))
    expect(codeOf(await w.change({ kind: 'set-readonly', what: APP, readonly: false }))).toBe(NO)
    expect(codeOf(await w.adjust({ readonly: [{ id: 'm2', readonly: false }] }))).toBe(NO)
    expect(await w.shown()).toEqual(['/app (read)', '/srv/ref (read)'])
    valueOf(await w.change({ kind: 'set-readonly', what: APP, readonly: false }, PERSON))
    valueOf(await w.adjust({ readonly: [{ id: 'm2', readonly: false }] }, PERSON))
    expect(await w.shown()).toEqual(['/app', '/srv/ref'])
  })

  it.each([
    ['the same place', FREE],
    ['a directory in it', dir('/srv/ref/src')],
    ['a directory around it', dir('/srv')],
  ] as const)(
    'is remembered once it is gone: %s is attached to be written by a person, and by the agent for reading only',
    async (_what, what) => {
      const w = await referring()
      valueOf(await w.change({ kind: 'detach', what: REF }))
      expect(await w.kept()).toEqual([['/srv/ref', '/srv/ref']])
      const before = await w.shown()
      expect(codeOf(await w.change({ kind: 'attach', what }))).toBe(NO)
      expect(await w.shown()).toEqual(before)
      valueOf(await w.change({ kind: 'attach', what: markReadonly(what, true) }))
      valueOf(await w.change({ kind: 'detach', what }))
      valueOf(await w.change({ kind: 'attach', what }, PERSON))
      expect(await w.shown()).toEqual(['/app', what.identity])
    },
  )

  it('is forgotten when a person attaches it to be written, and not when the agent attaches it to read', async () => {
    const w = await referring()
    valueOf(await w.change({ kind: 'detach', what: REF }))
    valueOf(await w.change({ kind: 'attach', what: REF }))
    expect(await w.kept()).toHaveLength(1)
    valueOf(await w.change({ kind: 'detach', what: REF }))
    valueOf(await w.change({ kind: 'attach', what: FREE }, PERSON))
    expect(await w.kept()).toEqual([])
    valueOf(await w.change({ kind: 'detach', what: FREE }))
    expect(valueOf(await w.change({ kind: 'attach', what: FREE })).changed).toBe(true)
  })

  it('stays while another place reaches it: the agent may not take it away', async () => {
    const w = await referring([['top', dir('/srv')]])
    expect(codeOf(await w.change({ kind: 'detach', what: REF }))).toBe(NO)
    expect(codeOf(await w.adjust({ remove: ['m2'] }))).toBe(NO)
    expect(await w.shown()).toEqual(['/app', '/srv/ref (read)', '/srv'])
    valueOf(await w.change({ kind: 'detach', what: REF }, PERSON))
    expect(await w.shown()).toEqual(['/app', '/srv'])
  })

  it('is not written through another DRB, taken whole or made from this one, before or after all was taken away', async () => {
    const w = await referring()
    const open = await w.make('Open', [['ref', FREE]])
    const use = (by: Actor, key: string) => w.services.use.use(ASKER, by, HERE, open, key)
    expect(codeOf(await use(AGENT, 'u1'))).toBe(NO)
    expect(codeOf(await w.change({ kind: 'replace', what: inner(open) }))).toBe(NO)
    const keep = [{ member: 'm2' as never, ref: FREE }]
    const from = { from: w.id, reference: false, title: 'Copy', purpose: '', scope: '' }
    const derive = (by: Actor, over: object) =>
      w.services.manage.derive(ASKER, by, { ...from, keep: [], add: [], request: 'd', ...over })
    expect(codeOf(await derive(AGENT, { keep }))).toBe(NO)
    expect(codeOf(await derive(AGENT, { add: [{ ref: FREE, role: role('ref') }] }))).toBe(NO)
    expect((await derive(PERSON, { keep })).kind).toBe('done')
    valueOf(await w.services.use.leave(ASKER, AGENT, HERE, 'l1'))
    expect([await w.shown(), await w.kept()]).toEqual([[], [['/srv/ref', '/srv/ref']]])
    expect(codeOf(await use(AGENT, 'u2'))).toBe(NO)
    expect(codeOf(await w.change({ kind: 'attach', what: FREE }))).toBe(NO)
    expect((await use(PERSON, 'u3')).kind).toBe('done')
    expect([await w.shown(), await w.kept()]).toEqual([['/srv/ref'], []])
  })

  it('stays for reading only beside a DRB that holds it to be written, so taking the mark away with it is refused', async () => {
    const w = await referring()
    const open = await w.make('Open', [['ref', FREE]])
    valueOf(await w.change({ kind: 'attach', what: inner(open) }))
    expect(codeOf(await w.change({ kind: 'detach', what: REF }))).toBe(NO)
    expect(await w.shown()).toEqual(['/app', '/srv/ref (read)', '/srv/ref'])
  })

  it('is not opened by an agent that swaps it in the definition, in one adjustment or in two', async () => {
    const w = await referring()
    const add = [{ ref: FREE, role: role('ref') }]
    expect(codeOf(await w.adjust({ remove: ['m2'], add }))).toBe(NO)
    valueOf(await w.adjust({ remove: ['m2'] }))
    expect(await w.kept()).toEqual([['/srv/ref', '/srv/ref']])
    expect(codeOf(await w.adjust({ add }))).toBe(NO)
    valueOf(await w.adjust({ add: [{ ref: REF, role: role('ref') }] }))
    expect(await w.shown()).toEqual(['/app', '/srv/ref (read)'])
  })

  it('is guarded for every session its DRB reaches, and for an agent whose session does not work with it', async () => {
    const w = await referring()
    const outer = await w.make('Outer', [
      ['site', inner(w.id)],
      ['top', dir('/srv')],
    ])
    w.ports.selected.set(THERE, outer)
    // Nothing here reaches it, but there another place does.
    expect(codeOf(await w.adjust({ remove: ['m2'] }))).toBe(NO)
    w.ports.selected.set(THERE, null)
    w.ports.selected.set(HERE, null)
    valueOf(await w.adjust({ remove: ['m2'] }))
    expect(codeOf(await w.adjust({ add: [{ ref: FREE, role: role('ref') }] }))).toBe(NO)
  })

  it('is remembered when the session left its DRB in another way, for as long as the record did not know', async () => {
    const w = await referring()
    const by = { kind: 'system', component: 'session' } as const
    w.ports.selected.set(HERE, null)
    valueOf(await w.services.use.moved(ASKER, by, HERE, null))
    expect(await w.kept()).toEqual([['/srv/ref', null]])
    expect(codeOf(await w.change({ kind: 'attach', what: FREE }))).toBe(NO)
    expect(valueOf(await w.change({ kind: 'attach', what: APP })).changed).toBe(true)
  })

  it('is not remembered as left where a person let it be written and it stands by itself since', async () => {
    const w = await referring()
    const only = async (what: AttachOperation) => valueOf(await w.change(what, PERSON))
    w.ports.selected.set(THERE, w.id)
    const copy = { operation: { kind: 'detach', what: APP } as const, way: 'copy' as const }
    const { seen } = valueOf(await w.services.attached.read(ASKER, HERE))
    valueOf(
      await w.services.attached.change(ASKER, PERSON, HERE, { ...copy, seen, request: 'copy' }),
    )
    await only({ kind: 'set-readonly', what: REF, readonly: false })
    expect(valueOf(await w.services.attached.read(ASKER, HERE)).seen).toMatchObject({
      kind: 'resource',
      ref: FREE,
    })
    expect(await w.kept()).toEqual([])
  })

  it('lets the agent do nothing while what is kept, or who works with the DRB, cannot be read', async () => {
    const w = world([], {
      over: real => ({
        kept: async () => ({ kind: 'unavailable' }),
        attach: real.attach,
      }),
    })
    w.ports.whole.add('/app')
    const attach = { kind: 'attach', what: APP } as const
    const ask = (by: Actor, request: string) =>
      w.services.attached.change(ASKER, by, HERE, {
        operation: attach,
        request,
        seen: { kind: 'none', emptied: false },
      })
    expect((await ask(AGENT, 'a')).kind).toBe('basis-unavailable')
    expect((await ask(PERSON, 'b')).kind).toBe('done')
    const r = await referring()
    const silent = async () => ({ kind: 'unavailable', reason: 'x' }) as const
    r.ports.over({ consumers: { ...r.ports.ports().consumers!, using: silent } })
    expect((await r.adjust({ remove: ['m1'] })).kind).toBe('basis-unavailable')
    expect((await r.adjust({ remove: ['m2'] }, PERSON)).kind).toBe('basis-unavailable')
    expect((await r.adjust({ remove: ['m1'] }, PERSON)).kind).toBe('done')
  })
})
