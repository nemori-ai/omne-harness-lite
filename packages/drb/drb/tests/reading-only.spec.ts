import { describe, expect, it } from 'vitest'
import {
  markReadonly,
  readsOnly,
  type Actor,
  type AttachOperation,
  type DrbId,
  type Freed,
  type HeldMark,
  type NamedChange,
} from '@omne-harness/drb-contract'
import { AGENT, ASKER, codeOf, dir, inner, PERSON, TENANT, valueOf, world } from './world.ts'

const HERE = 'session-1'
const REF = markReadonly(dir('/srv/ref'), true)
const FREE = dir('/srv/ref')
const APP = dir('/app')

const elsewhere = (name: string, directory: string): Omit<HeldMark, 'over'> => ({
  mark: `drb_elsewhere/m1#${name}`,
  name,
  directories: [directory],
  attached: false,
})
const OLD = elsewhere('2', '/srv/ref')
const AROUND = elsewhere('3', '/srv')
const LATER = elsewhere('4', '/srv/ref')

/** A session that selects a DRB people named, with `/app` to write and `/srv/ref` for reading only, and keeps these marks from others. */
async function referring(...marks: readonly Omit<HeldMark, 'over'>[]) {
  const order: string[] = []
  const w = world([], {
    over: real => ({
      async attach(...asked) {
        order.push('DRB')
        return real.attach(...asked)
      },
    }),
  })
  for (const whole of ['/app', '/srv/ref', '/srv']) w.ports.whole.add(whole)
  const id = await w.make('Site', [
    ['app', APP],
    ['ref', REF],
  ])
  valueOf(await w.services.use.use(ASKER, PERSON, HERE, id, 'use'))
  w.ports.marks.set(HERE, marks)
  const real = w.ports.ports().consumers!
  w.ports.over({
    consumers: {
      ...real,
      async select(...asked) {
        order.push('session')
        return real.select(...asked)
      },
    },
  })
  order.length = 0
  const own = `${id}/m2#1`
  let keys = 0
  const change = async (
    operation: AttachOperation,
    by: Actor = AGENT,
    frees?: readonly string[],
    request = `r${String((keys += 1))}`,
  ) => {
    const { seen } = valueOf(await w.services.attached.read(ASKER, HERE))
    const input = { operation, seen, request, ...(frees === undefined ? {} : { frees }) }
    return w.services.attached.change(ASKER, by, HERE, input)
  }
  const shown = async () =>
    valueOf(await w.services.attached.read(ASKER, HERE)).places.map(
      ({ ref }) => `${ref.identity}${readsOnly(ref) ? ' (read)' : ''}`,
    )
  const adjust = async (change: NamedChange, by: Actor = AGENT) => {
    const at = await w.store.get(TENANT, id)
    const revision = at.kind === 'read' ? (at.value?.definition.revision ?? 0) : 0
    return w.services.manage.adjust(ASKER, by, id, revision, change)
  }
  const freed = () => w.ports.selecting.flatMap(each => each.frees ?? [])
  const keptIn = async () => {
    const at = await w.store.get(TENANT, id)
    const kept = at.kind === 'read' ? at.value?.definition.kept : undefined
    return (kept ?? []).map(({ ref }) => ref.identity)
  }
  return { ...w, id, own, change, shown, adjust, freed, order, keptIn }
}
const all: (mark: Readonly<{ mark: string }>) => Freed = ({ mark }) => ({ mark, allows: null })
const unmark = { kind: 'set-readonly', what: FREE, readonly: false } as const

describe('a place for reading only, and an agent', () => {
  it('is made so by the agent, and only a person makes it otherwise', async () => {
    const w = await referring()
    valueOf(await w.change({ kind: 'set-readonly', what: APP, readonly: true }))
    expect(codeOf(await w.change({ ...unmark, what: APP }))).toBe('only-a-person')
    expect(codeOf(await w.adjust({ readonly: [{ id: 'ref', readonly: false }] }))).toBe(
      'only-a-person',
    )
    expect(await w.shown()).toEqual(['/app (read)', '/srv/ref (read)'])
    valueOf(await w.change({ ...unmark, what: APP }, PERSON))
    valueOf(await w.adjust({ readonly: [{ id: 'ref', readonly: false }] }, PERSON))
    expect(await w.shown()).toEqual(['/app', '/srv/ref'])
  })

  it('stays kept in the DRB when the agent takes it away, comes back for reading only, and goes for good when a person takes it away', async () => {
    const w = await referring()
    valueOf(await w.change({ kind: 'detach', what: REF }))
    expect([await w.shown(), await w.keptIn()]).toEqual([['/app'], ['/srv/ref']])
    expect(codeOf(await w.change({ kind: 'detach', what: REF }))).toBe('not-attached')
    expect(codeOf(await w.change(unmark))).toBe('only-a-person')
    valueOf(await w.change({ kind: 'attach', what: FREE }))
    expect([await w.shown(), await w.keptIn()]).toEqual([['/app', '/srv/ref (read)'], []])
    for (const operation of [{ kind: 'detach', what: REF }, unmark] as const) {
      valueOf(await w.change({ kind: 'detach', what: REF }))
      valueOf(await w.change(operation, PERSON))
      expect([await w.shown(), await w.keptIn()]).toEqual([['/app'], []])
      valueOf(await w.change({ kind: 'attach', what: REF }))
    }
  })

  it('is said to be for reading only still when the agent attaches it to be written, whatever else came of it', async () => {
    const w = await referring(OLD)
    valueOf(await w.services.use.leave(ASKER, AGENT, HERE, 'leave'))
    const done = valueOf(await w.change({ kind: 'attach', what: FREE }))
    const { mark, name: marked } = OLD
    expect(done.still).toEqual([{ place: 'ref', mark, marked }])
    expect(w.freed()).toEqual([])
    const open = await w.make('Open', [['ref', FREE]])
    const whole = valueOf(await w.change({ kind: 'replace', what: inner(open) }))
    expect(whole.still).toEqual([{ place: 'ref', mark, marked }])
  })
})

describe('what a person lets go of', () => {
  it('is every mark over the place that they saw, in the session before in the DRB, and none made since', async () => {
    const w = await referring(OLD, AROUND, LATER)
    const seen = [w.own, OLD.mark, AROUND.mark]
    const done = valueOf(await w.change(unmark, PERSON, seen))
    expect(w.order).toEqual(['session', 'DRB'])
    expect(w.freed()).toEqual([all(OLD), { mark: AROUND.mark, allows: '/srv/ref' }])
    expect(done.freed).toEqual([OLD.name, AROUND.name])
    expect(done.still.map(each => each.mark)).toEqual([AROUND.mark, LATER.mark])
    expect(await w.shown()).toEqual(['/app', '/srv/ref'])
  })

  it('is done by the DRB alone when nothing from elsewhere keeps it', async () => {
    const w = await referring()
    valueOf(await w.change(unmark, PERSON, [w.own]))
    expect(w.order).toEqual(['DRB'])
  })

  it('is let go of when the DRB lets it be written already, and is no change when nothing keeps it', async () => {
    const w = await referring(OLD)
    valueOf(await w.adjust({ readonly: [{ id: 'ref', readonly: false }] }, PERSON))
    const done = valueOf(await w.change(unmark, PERSON, [OLD.mark]))
    expect([done.changed, w.freed()]).toEqual([true, [all(OLD)]])
    expect(valueOf(await w.change(unmark, PERSON, [OLD.mark])).changed).toBe(false)
  })

  it('takes nothing with it from the agent', async () => {
    const w = await referring(OLD)
    valueOf(await w.change({ kind: 'detach', what: REF }, AGENT, [OLD.mark]))
    valueOf(await w.change({ kind: 'attach', what: FREE }, AGENT, [OLD.mark]))
    expect(w.freed()).toEqual([])
  })

  it('goes for what marks the place itself when they take it away, and opens nothing around it', async () => {
    const w = await referring(OLD, AROUND)
    valueOf(await w.change({ kind: 'detach', what: REF }, PERSON, [OLD.mark, AROUND.mark]))
    expect(w.freed()).toEqual([all(OLD)])
  })

  it('is let go of though the place is attached no more, and what was never there is not attached', async () => {
    const w = await referring(OLD)
    valueOf(await w.adjust({ remove: ['ref'] }, PERSON))
    expect(valueOf(await w.change(unmark, PERSON, [OLD.mark])).freed).toEqual([OLD.name])
    expect(codeOf(await w.change(unmark, PERSON, [OLD.mark]))).toBe('not-attached')
  })

  it('is let go of by where it is, in the session and in the DRB that keeps it: then the agent attaches it to be written', async () => {
    const w = await referring()
    valueOf(await w.change({ kind: 'detach', what: REF }))
    const own = { mark: w.own, name: 'ref', directories: ['/srv/ref'], attached: false }
    w.ports.marks.set(HERE, [own, OLD])
    const { held } = valueOf(await w.services.attached.read(ASKER, HERE))
    expect(held.map(({ mark, ref }) => [mark, ref])).toEqual([
      [w.own, REF],
      [OLD.mark, undefined],
    ])
    w.order.length = 0
    const done = valueOf(await w.change({ ...unmark, what: held[0]!.ref! }, PERSON, [w.own]))
    expect([w.order, w.freed(), done.freed]).toEqual([['session', 'DRB'], [all(own)], ['ref']])
    expect(await w.keptIn()).toEqual([])
    valueOf(await w.change({ kind: 'attach', what: FREE }))
    expect(await w.shown()).toEqual(['/app', '/srv/ref'])
  })

  it('goes along with a DRB that has to be made first, in the commit that selects it', async () => {
    const w = await referring(OLD)
    w.ports.selected.delete(HERE)
    w.ports.resources.set(HERE, APP)
    w.ports.answers.select = { kind: 'unknown' }
    const attach = { kind: 'attach', what: FREE } as const
    const asked = [attach, PERSON, [OLD.mark], 'one key'] as const
    expect((await w.change(...asked)).kind).toBe('unknown')
    expect(w.order).toEqual(['DRB', 'session'])
    w.ports.answers.select = { kind: 'done' }
    await w.drain()
    expect(w.ports.selecting.at(-1)).toMatchObject({ frees: [all(OLD)], to: { kind: 'drb' } })
    expect(await w.shown()).toEqual(['/app', '/srv/ref'])
  })

  it('is all they saw when they have the session work in another DRB', async () => {
    const w = await referring(OLD, AROUND)
    const open = await w.make('Open', [['app', APP]])
    valueOf(await w.services.use.use(ASKER, PERSON, HERE, open, 'other', [OLD.mark, AROUND.mark]))
    expect(w.freed()).toEqual([all(OLD), all(AROUND)])
  })

  it('stopped between the session and the DRB shows for reading only still, and is done by asking again', async () => {
    const w = await referring(OLD)
    const seen = [w.own, OLD.mark]
    w.store.failNext('rolled-back')
    expect((await w.change(unmark, PERSON, seen)).kind).toBe('basis-unavailable')
    expect(w.freed()).toEqual([all(OLD)])
    expect(await w.shown()).toEqual(['/app', '/srv/ref (read)'])
    valueOf(await w.change(unmark, PERSON, seen))
    expect(await w.shown()).toEqual(['/app', '/srv/ref'])
    expect(w.order).toEqual(['session', 'DRB', 'DRB'])
  })

  it('is not what is attached in the DRB they have it work in again as it is, only what is attached no more', async () => {
    const w = await referring()
    const gone = { ...OLD, mark: `${w.id}/m9#1` }
    w.ports.marks.set(HERE, [
      { mark: w.own, name: 'ref', directories: ['/srv/ref'], attached: true },
      gone,
    ])
    valueOf(await w.services.use.use(ASKER, PERSON, HERE, w.id, 'again', [w.own, gone.mark]))
    expect(w.freed()).toEqual([all(gone)])
  })

  it('goes for the main one another takes the place of, though that one is for reading only too', async () => {
    const w = await referring({ ...OLD, directories: ['/app'] })
    const what = markReadonly(dir('/srv/new'), true)
    valueOf(await w.change({ kind: 'replace', what }, PERSON, [OLD.mark]))
    expect(w.freed()).toEqual([all(OLD)])
  })

  it('leaves a session that is limited to nothing so, and one that had all taken away so', async () => {
    for (const emptied of [false, true]) {
      const w = await referring(OLD)
      if (emptied) valueOf(await w.services.use.leave(ASKER, PERSON, HERE, 'leave'))
      else w.ports.selected.delete(HERE)
      w.ports.selecting.length = 0
      valueOf(await w.change(unmark, PERSON, [OLD.mark]))
      expect(w.ports.selecting.map(({ to }) => to)).toEqual([
        { kind: emptied ? 'emptied' : 'none' },
      ])
      const { seen } = valueOf(await w.services.attached.read(ASKER, HERE))
      expect(seen).toEqual({ kind: 'none', emptied })
    }
  })

  it('answers what still keeps a place from being written the same when the request is asked again', async () => {
    const w = await referring(OLD)
    const { seen } = valueOf(await w.services.attached.read(ASKER, HERE))
    const input = { operation: { kind: 'attach', what: FREE }, seen, request: 'k' } as const
    const first = valueOf(await w.services.attached.change(ASKER, PERSON, HERE, input))
    expect(first.still).toMatchObject([{ place: 'ref', mark: OLD.mark }])
    const again = valueOf(await w.services.attached.change(ASKER, PERSON, HERE, input))
    expect(again.still).toEqual(first.still)
    w.ports.marks.set(HERE, [])
    const later = valueOf(await w.services.attached.change(ASKER, PERSON, HERE, input))
    expect(later.still).toEqual([])
  })

  it('is marked again when the session writes in it all the same, and is no change when a mark keeps it', async () => {
    const w = await referring()
    const mark = { ...unmark, readonly: true } as const
    const own = { mark: w.own, name: 'ref', directories: ['/srv/ref'], attached: true }
    w.ports.marks.set(HERE, [own])
    expect(valueOf(await w.change(mark)).changed).toBe(false)
    w.ports.marks.set(HERE, [])
    expect(valueOf(await w.change(mark)).changed).toBe(true)
    const at = await w.store.get(TENANT, w.id)
    expect(at.kind === 'read' && at.value?.definition.members[1]?.mark?.no).toBe(2)
  })

  it('writes nothing in the DRB when the session selects something else since', async () => {
    const w = await referring(OLD)
    const real = w.ports.ports().consumers!
    w.ports.over({ consumers: { ...real, select: async () => ({ kind: 'changed' }) } })
    expect(codeOf(await w.change(unmark, PERSON, [OLD.mark]))).toBe('changed-since')
    expect(w.order).toEqual([])
  })
})

describe('the marks of some DRBs', () => {
  const marksOf = async (
    w: Awaited<ReturnType<typeof referring>>,
    drbs: readonly DrbId[],
    carried: readonly string[] = [],
  ) =>
    valueOf(await w.services.selection.marks(ASKER, drbs, carried)).map(
      ({ mark, attached, gave }) => [mark, attached, gave.state],
    )

  it('are told with where each is now, those carried from before as long as they stand', async () => {
    const w = await referring()
    expect(await marksOf(w, [w.id])).toEqual([[w.own, true, 'given']])
    valueOf(await w.change({ kind: 'detach', what: REF }))
    expect(await marksOf(w, [], [w.own])).toEqual([[w.own, false, 'given']])
    valueOf(await w.adjust({ remove: ['m2'] }, PERSON))
    expect(await marksOf(w, [w.id], [w.own, 'nothing'])).toEqual([])
  })

  it('stay when the DRB is released or deleted, one in it too', async () => {
    for (const how of ['release', 'delete'] as const) {
      const w = await referring()
      const outer = await w.make('Outer', [['site', inner(w.id)]])
      const within = `${outer}/m1/m2#1`
      for (const id of [w.id, outer]) {
        const { basis } = valueOf(await w.services.close.impact(ASKER, id, how))
        valueOf(await w.services.close[how](ASKER, PERSON, id, basis))
      }
      const all = await marksOf(w, [w.id, outer], [w.own, within])
      expect(all.map(([mark]) => mark).sort()).toEqual([w.own, within].sort())
    }
  })

  it('cannot be told while the storage cannot be read, or asks nothing when there are none', async () => {
    const w = await referring()
    w.store.unreadable(true)
    expect((await w.services.selection.marks(ASKER, [w.id], [])).kind).toBe('basis-unavailable')
    expect(await w.services.selection.marks(ASKER, [], [])).toEqual({ kind: 'done', value: [] })
  })
})
