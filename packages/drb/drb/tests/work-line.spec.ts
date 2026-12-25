import { describe, expect, it } from 'vitest'
import {
  markReadonly,
  targetKey,
  type Actor,
  type AttachOperation,
} from '@omne-harness/drb-contract'
import { campaign, mailKind, SESSION, target, thread, whole } from './mail-world.ts'
import { SESSION_SIDE } from '../src/testing/index.ts'
import { ASKER, codeOf, dir, follow, PERSON, TENANT, valueOf, world } from './world.ts'

const NEXT: Actor = { kind: 'agent', principal: 'p', consumer: 'session-2' }
const ALL = [target('t1'), target('t2')]
type Campaign = Awaited<ReturnType<typeof campaign>>
const NOT_YET = { kind: 'unavailable', reason: 'session-2 is not created yet' } as const

/** Session-1 follows the DRB, then hands its work on to session-2, which selected the same DRB. */
async function handedOn() {
  const w = await campaign()
  valueOf(await w.services.use.subscribe(ASKER, follow('session-1', w.id)))
  goesOn(w)
  w.ports.selected.set('session-2', w.id)
  return w
}
function goesOn(w: Campaign): void {
  const line = { line: 'session-1', head: 'session-2' }
  for (const session of ['session-1', 'session-2'])
    w.ports.lines.set(session, { kind: 'read', value: line })
}
const settle = (w: Campaign) => w.services.outbox.settle(TENANT, { kind: 'subscriptions' })
const moved = (w: Campaign, session: string, to: Campaign['id'] | null) =>
  w.services.use.moved(ASKER, SESSION_SIDE, session, to)
const followers = async (w: Campaign) =>
  valueOf(await w.services.manage.show(ASKER, w.id)).follows.map(({ recipient }) => recipient)

describe('a session that hands its work on goes on following what the work followed', () => {
  it('keeps the subscriptions through the archive of the session that asked, and says who follows now', async () => {
    const w = await handedOn()
    const stood = w.stands('session:session-1')
    expect(stood).toEqual(w.keys(whole(w.id), ...ALL))
    w.ports.selected.set('session-1', null)
    valueOf(await moved(w, 'session-1', null))
    expect([await settle(w), w.stands('session:session-1')]).toEqual([{ kind: 'done' }, stood])
    expect(w.stands('session:session-2')).toEqual([])
    expect(await followers(w)).toEqual([{ kind: 'session', consumer: 'session-2' }])
  })

  it('ends them when the session that goes on stops reaching the DRB', async () => {
    const w = await handedOn()
    valueOf(await w.services.use.leave(ASKER, NEXT, 'session-2', 'l1'))
    expect([await settle(w), w.stands('session:session-1')]).toEqual([{ kind: 'done' }, []])
    expect((await w.rows()).intents).toEqual([])
  })

  it('waits while the session that goes on is not created: nothing is ended and nothing removed', async () => {
    const w = await handedOn()
    const stood = w.stands('session:session-1')
    w.ports.lines.set('session-1', NOT_YET)
    w.ports.selected.set('session-1', null)
    expect(await moved(w, 'session-1', null)).toMatchObject({ kind: 'basis-unavailable' })
    await settle(w)
    expect(w.stands('session:session-1')).toEqual(stood)
    expect((await w.rows()).intents).toHaveLength(1)
    expect(await followers(w)).toEqual([SESSION])
  })
})

describe('the session that goes on follows and stops following for the work', () => {
  it('writes for the work, once: what the first session followed is the same follow', async () => {
    const w = await handedOn()
    const writes = w.ports.writes.length
    valueOf(await w.services.use.subscribe(ASKER, follow('session-2', w.id)))
    expect([(await w.rows()).intents.length, w.ports.writes.length]).toEqual([1, writes])
    const fresh = await campaign()
    goesOn(fresh)
    fresh.ports.selected.set('session-2', fresh.id)
    valueOf(await fresh.services.use.subscribe(ASKER, follow('session-2', fresh.id, 'zhang')))
    expect(fresh.stands('session:session-1')).toEqual([targetKey(target('t1'))])
  })

  it('ends what the first session followed', async () => {
    const w = await handedOn()
    valueOf(await w.services.use.unsubscribe(ASKER, follow('session-2', w.id)))
    expect([(await w.rows()).intents, w.stands('session:session-1')]).toEqual([[], []])
  })

  it('records and ends nothing while its line cannot be read', async () => {
    const w = await handedOn()
    w.ports.lines.set('session-2', { kind: 'unavailable', reason: 'Session is not there' })
    const answers = [
      await w.services.use.subscribe(ASKER, follow('session-2', w.id, 'zhang')),
      await w.services.use.unsubscribe(ASKER, follow('session-2', w.id)),
    ]
    expect(answers.map(each => each.kind)).toEqual(['basis-unavailable', 'basis-unavailable'])
    expect((await w.rows()).intents).toHaveLength(1)
  })

  it('takes a subscription that stood before intents were recorded over for the work', async () => {
    const w = await campaign()
    goesOn(w)
    w.ports.selected.set('session-2', w.id)
    w.ports.legacy.set(w.id, [{ consumer: 'session-2', origin: { by: 'a call' } }])
    await settle(w)
    expect((await w.rows()).intents.map(({ recipient }) => recipient)).toEqual([SESSION])
  })
})

describe('a DRB handed over to a session that handed its work on', () => {
  it('is recorded with the session that took it, so where it went is read there', async () => {
    const w = world(['/hidden'], { kinds: { mail: mailKind } })
    const drb = await w.make('poster', [['zhang', thread('t1')]])
    w.ports.lines.set('session-1', {
      kind: 'read',
      value: { line: 'session-1', head: 'session-2' },
    })
    const input = { drb, to: 'session-1', request: 'h1', words: 'take it' }
    valueOf(await w.services.use.handoff(ASKER, PERSON, input))
    const working = { kind: 'working', run: 'run-1' } as const
    w.ports.fates.set('session-2/h1', { kind: 'read', value: working })
    const [entry] = valueOf(await w.services.manage.show(ASKER, drb)).handoffs
    expect([entry?.what, entry?.fate]).toEqual([
      { kind: 'handoff', to: 'session-2', input: 'h1' },
      working,
    ])
  })
})

describe('a place for reading only that left the work', () => {
  const REF = dir('/srv/ref')
  /** Session-1 leaves a DRB with a place for reading only, before or after it hands its work on to session-2. */
  async function left(before: boolean) {
    const w = world()
    for (const whole of ['/app', '/srv/ref']) w.ports.whole.add(whole)
    const id = await w.make('Site', [
      ['app', dir('/app')],
      ['ref', markReadonly(REF, true)],
    ])
    valueOf(await w.services.use.use(ASKER, PERSON, 'session-1', id, 'use'))
    const leave = async () =>
      valueOf(await w.services.use.leave(ASKER, PERSON, 'session-1', 'leave'))
    const handOn = () => {
      for (const session of ['session-1', 'session-2'])
        w.ports.lines.set(session, {
          kind: 'read',
          value: { line: 'session-1', head: 'session-2' },
        })
      w.ports.resources.set('session-2', dir('/app'))
    }
    if (before) await leave()
    handOn()
    if (!before) await leave()
    let keys = 0
    const change = (operation: AttachOperation, by: Actor = NEXT, session = 'session-2') =>
      w.services.attached.change(ASKER, by, session, {
        operation,
        request: `r${String((keys += 1))}`,
      })
    const kept = async (session: string) => {
      const read = await w.store.kept(TENANT, session)
      return read.kind === 'read' ? read.value.map(each => each.ref.identity) : read
    }
    return { ...w, change, kept }
  }

  it.each([true, false])(
    'is not written by the agent of the session that goes on, whether it left before the work was handed on: %s',
    async before => {
      const w = await left(before)
      expect(codeOf(await w.change({ kind: 'attach', what: REF }))).toBe('only-a-person')
      expect([await w.kept('session-1'), await w.kept('session-2')]).toEqual([['/srv/ref'], []])
      valueOf(await w.change({ kind: 'attach', what: REF }, PERSON))
      expect(await w.kept('session-1')).toEqual([])
    },
  )

  it('stays kept for the work when only the session that handed it on may write there again', async () => {
    const w = await left(true)
    valueOf(await w.change({ kind: 'attach', what: REF }, PERSON, 'session-1'))
    expect(await w.kept('session-1')).toEqual(['/srv/ref'])
    expect(codeOf(await w.change({ kind: 'attach', what: REF }))).toBe('only-a-person')
  })

  it('is not lost while the session that goes on is not created: what would lose it is not done', async () => {
    const w = await left(true)
    w.ports.lines.set('session-1', NOT_YET)
    const reading = markReadonly(dir('/app'), true)
    const shut = await w.make('Shut', [['app', reading]])
    valueOf(await w.services.use.use(ASKER, PERSON, 'session-1', shut, 'again'))
    const leaving = w.services.use.leave(ASKER, PERSON, 'session-1', 'later')
    expect(await leaving).toMatchObject({ kind: 'basis-unavailable' })
  })
})
