import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { canonicalImpact, type Drb, type DrbId, type Instant } from '@omne-harness/drb-contract'
import { directoryKind } from '../src/testing/index.ts'
import { AGENT, ASKER, codeOf, dir, inner, OTHER, PERSON, TENANT, valueOf, world } from './world.ts'

const UNREAD = { kind: 'unavailable' } as const
const UNREADABLE = { kind: 'basis-unavailable', reason: 'the DRB storage cannot be read now' }
const NOT_FOUND = {
  kind: 'refused',
  refusal: { code: 'not-found', reason: 'no such DRB', next: 'find lists the DRBs of this tenant' },
}
const AT = '2026-11-30T12:00:00.000Z' as Instant

type Reading = 'get' | 'operations' | 'records' | 'live'

/** A world whose repository can be told to answer "cannot read" for one read, or to show a DRB as it stood. */
function tweaked() {
  const down = new Set<Reading>()
  const shown: {
    frozen: Drb | null
    afterClose: Reading | null
    beforeClose: (() => Promise<unknown>) | null
  } = {
    beforeClose: null,
    frozen: null,
    afterClose: null,
  }
  const w = world(['/hidden'], {
    over: real => ({
      get: (tenant, id) =>
        down.has('get')
          ? Promise.resolve(UNREAD)
          : shown.frozen === null
            ? real.get(tenant, id)
            : Promise.resolve({ kind: 'read' as const, value: shown.frozen }),
      operations: (tenant, id) =>
        down.has('operations') ? Promise.resolve(UNREAD) : real.operations(tenant, id),
      records: (tenant, id, after, limit) =>
        down.has('records') ? Promise.resolve(UNREAD) : real.records(tenant, id, after, limit),
      around: (tenant, ids) =>
        down.has('live') ? Promise.resolve(UNREAD) : real.around(tenant, ids),
      close: async (tenant, command) => {
        await shown.beforeClose?.()
        const answer = await real.close(tenant, command)
        if (shown.afterClose !== null) down.add(shown.afterClose)
        return answer
      },
    }),
  })
  return { ...w, down, shown }
}

const operate = (
  w: ReturnType<typeof world>,
  drb: string,
  operation: string,
  request: string | null = null,
) =>
  w.services.operate.do(ASKER, AGENT, {
    drb: drb as never,
    operation,
    input: { path: 'a' },
    request,
  })

describe('what the impact says', () => {
  it('reads an empty contribution from a port this deployment does not adapt, and none of it when an adapted port cannot be read', async () => {
    const w = world()
    const id = await w.make('book', [['drafts', dir('/drafts')]])
    w.ports.without('consumers', 'subscriptions', 'schedules', 'programCalls')
    expect(valueOf(await w.services.close.impact(ASKER, id, 'release')).impact).toEqual({
      users: [],
      subscribers: [],
      schedules: [],
      unsettled: [],
    })
    const w2 = world()
    const id2 = await w2.make('book', [['drafts', dir('/drafts')]])
    w2.ports.selected.set('session-1', id2)
    const using = w2.ports.ports().consumers
    if (using !== undefined)
      using.using = async () => ({ kind: 'unavailable', reason: 'the session directory is down' })
    expect(await w2.services.close.impact(ASKER, id2, 'release')).toEqual({
      kind: 'basis-unavailable',
      reason: 'the session directory is down',
    })
  })

  it('is the view of what stays and a basis that is the digest of the impact, with the last entry it saw', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    valueOf(await operate(w, id, 'drafts.write'))
    valueOf(await operate(w, id, 'drafts.write'))
    w.ports.live.add('call-2')
    const view = valueOf(await w.services.close.impact(ASKER, id, 'release'))
    expect(valueOf(await w.services.close.impact(ASKER, id, 'delete')).open).toBe(true)
    expect(view.open).toBe(true)
    expect(view.stays).toEqual([
      '成员本身：它们指向的东西不动',
      '各会话的记录，以及经它发出的调用的结局',
    ])
    expect([view.action, view.impact, view.calls, view.seenSeq]).toEqual([
      'release',
      { users: [], subscribers: [], schedules: [], unsettled: ['call-2'] },
      ['call-2'],
      5,
    ])
    const digest = createHash('sha256')
      .update(`${id}\n${canonicalImpact('release', view.impact)}`)
      .digest('hex')
    expect(view.basis).toBe(`sha256:${digest}`)
  })

  it('lets a release go on the impact read after two operations, and refuses it when an operation is recorded between the reading and the commit', async () => {
    const w = tweaked()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    valueOf(await operate(w, id, 'drafts.write'))
    valueOf(await operate(w, id, 'drafts.write'))
    w.shown.beforeClose = () => operate(w, id, 'drafts.write')
    expect(await w.services.close.release(ASKER, PERSON, id, 'any')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'impact-changed',
        reason: 'an operation was started through it since the impact was read',
        next: 'read the impact again and confirm the new basis',
      },
    })
    w.shown.beforeClose = null
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    expect(valueOf(await w.services.close.release(ASKER, PERSON, id, basis)).drb.life.state).toBe(
      'released',
    )
  })

  it('is not made stale by a record that is no operation', async () => {
    const w = tweaked()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    valueOf(await operate(w, id, 'drafts.write'))
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    w.shown.beforeClose = () => w.services.manage.adjust(ASKER, PERSON, id, 1, { title: 'Summer' })
    expect(valueOf(await w.services.close.release(ASKER, PERSON, id, basis)).drb.life.state).toBe(
      'released',
    )
  })

  it('is not made stale by what is no operation, and says the new basis when what it touches changed', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    valueOf(await operate(w, id, 'drafts.write'))
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    valueOf(await w.services.manage.adjust(ASKER, PERSON, id, 1, { title: 'Summer' }))
    w.ports.selected.set('session-3', id)
    const now = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    expect(await w.services.close.release(ASKER, PERSON, id, basis)).toEqual({
      kind: 'refused',
      refusal: {
        code: 'impact-changed',
        reason: 'what this touches changed since the impact was read',
        next: 'read the impact again and confirm the new basis',
        detail: { basis: now },
      },
    })
    w.ports.selected.delete('session-3')
    const same = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    expect(valueOf(await w.services.close.release(ASKER, PERSON, id, same)).drb.life.state).toBe(
      'released',
    )
  })

  it('asks the calls only of the operations whose call is known, counts the unknown ones as not settled, and keeps each as not known at the release', async () => {
    const w = world()
    const asked: (readonly string[])[] = []
    const calls = w.ports.ports().programCalls!
    const real = calls.unsettled
    ;(calls as { unsettled: unknown }).unsettled = async (...args: Parameters<typeof real>) => {
      asked.push([...args[1]])
      return real(...args)
    }
    const quiet = await w.make('quiet', [])
    valueOf(await w.services.close.impact(ASKER, quiet, 'release'))
    expect(asked).toEqual([])
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    valueOf(await operate(w, id, 'drafts.write'))
    w.ports.answerCalls(() => ({ kind: 'refused', reason: 'no' }))
    await operate(w, id, 'drafts.send', 'k1')
    w.ports.answerCalls(() => ({ kind: 'unknown', call: null }))
    await operate(w, id, 'drafts.write')
    w.ports.live.add('call-1')
    const view = valueOf(await w.services.close.impact(ASKER, id, 'release'))
    expect(asked).toEqual([['call-1']])
    expect(view.impact.unsettled).toEqual(['call-1', 'operation #6'])
    valueOf(await w.services.close.release(ASKER, PERSON, id, view.basis))
    const records = valueOf(await w.services.manage.history(ASKER, id, 0, 50))
    expect(records.slice(-3).map(entry => entry.what)).toEqual([
      { kind: 'unsettled-at-release', call: 'call-1' },
      { kind: 'unsettled-at-release', call: 'operation #6' },
      { kind: 'released', revision: 1 },
    ])
  })

  it('counts a port this deployment does not adapt as nothing, and still names it when the action itself needs the port', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    w.ports.without('consumers', 'subscriptions', 'schedules')
    expect(valueOf(await w.services.close.impact(ASKER, id, 'release')).impact).toEqual({
      users: [],
      subscribers: [],
      schedules: [],
      unsettled: [],
    })
    const quiet = world()
    const bare = await quiet.make('bare', [['drafts', dir('/drafts')]])
    quiet.ports.without('programCalls')
    expect(
      valueOf(await quiet.services.close.impact(ASKER, bare, 'release')).impact.unsettled,
    ).toEqual([])
    expect((await operate(quiet, bare, 'drafts.write')).kind).toBe('basis-unavailable')
  })
})

describe('closing when the repository cannot be read', () => {
  it('gives no impact and commits nothing when the DRB, its operations or its records cannot be read', async () => {
    for (const reading of ['get', 'operations', 'records'] as const) {
      const w = tweaked()
      const id = await w.make('Spring', [['drafts', dir('/drafts')]])
      const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
      const commits = w.store.commits()
      w.down.add(reading)
      expect(await w.services.close.impact(ASKER, id, 'release'), reading).toEqual(UNREADABLE)
      expect(await w.services.close.impact(ASKER, id, 'delete'), reading).toEqual(UNREADABLE)
      expect(await w.services.close.release(ASKER, PERSON, id, basis), reading).toEqual(UNREADABLE)
      expect(await w.services.close.delete(ASKER, PERSON, id, basis), reading).toEqual(UNREADABLE)
      expect(w.store.commits(), reading).toBe(commits)
      w.down.delete(reading)
      expect(valueOf(await w.services.manage.show(ASKER, id)).drb.life.state, reading).toBe('open')
    }
  })

  it('names every member as not finished when the DRBs cannot be read after the close', async () => {
    const w = tweaked()
    const other = await w.make('other', [])
    const id = await w.make('Spring', [
      ['drafts', dir('/drafts')],
      ['all of other', inner(other)],
    ])
    w.shown.afterClose = 'live'
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    const released = valueOf(await w.services.close.release(ASKER, PERSON, id, basis))
    expect([released.drb.life.state, released.pending]).toEqual([
      'released',
      ['drafts', 'all of other'],
    ])
  })

  it('says why the storage did not commit, and that it would refuse the same again', async () => {
    const refused = { kind: 'rolled-back', said: 'command_limit: 9 > 8', lasting: true } as const
    const w = world([], { over: () => ({ sleep: async () => refused }) })
    const id = await w.make('Spring', [])
    expect(await w.services.close.sleep(ASKER, PERSON, id)).toEqual({
      kind: 'basis-unavailable',
      reason: 'the DRB storage did not commit: command_limit: 9 > 8',
      lasting: true,
    })
  })

  it('says a commit that did not happen, and one that is not known, for a close and for a sleep', async () => {
    const w = world()
    const id = await w.make('Spring', [])
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    w.store.failNext('rolled-back')
    expect(await w.services.close.release(ASKER, PERSON, id, basis)).toEqual({
      kind: 'basis-unavailable',
      reason: 'the DRB storage did not commit',
    })
    w.store.failNext('unknown')
    expect(await w.services.close.sleep(ASKER, PERSON, id)).toEqual({ kind: 'unknown' })
    w.store.failNext('rolled-back')
    expect(await w.services.close.wake(ASKER, PERSON, id)).toEqual({
      kind: 'basis-unavailable',
      reason: 'the DRB storage did not commit',
    })
    w.store.failNext('unknown')
    expect(await w.services.close.release(ASKER, PERSON, id, basis)).toEqual({ kind: 'unknown' })
  })
})

describe('what a close is judged against', () => {
  it('answers not found for a DRB that is not there or is another tenant, and says what is already so, before any commit', async () => {
    const w = world()
    const id = await w.make('Spring', [])
    const gone = await w.make('gone', [])
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    const goneBasis = valueOf(await w.services.close.impact(ASKER, gone, 'delete')).basis
    valueOf(await w.services.close.delete(ASKER, PERSON, gone, goneBasis))
    const commits = w.store.commits()
    for (const [who, drb] of [
      [OTHER, id],
      [ASKER, 'drb_zzzzzzzz'],
      [ASKER, gone],
    ] as const) {
      expect(await w.services.close.release(who, PERSON, drb as never, basis)).toEqual(NOT_FOUND)
      expect(await w.services.close.delete(who, PERSON, drb as never, basis)).toEqual(
        drb === gone
          ? {
              kind: 'refused',
              refusal: {
                code: 'already-deleted',
                reason: 'this DRB is deleted already',
                next: 'nothing is left to do',
              },
            }
          : NOT_FOUND,
      )
      expect(await w.services.close.impact(who, drb as never, 'release')).toEqual(NOT_FOUND)
    }
    expect(w.store.commits()).toBe(commits)
    valueOf(await w.services.close.release(ASKER, PERSON, id, basis))
    const released = w.store.commits()
    const already = {
      kind: 'refused',
      refusal: {
        code: 'already-released',
        reason: 'this DRB is released already',
        next: 'nothing is left to do',
      },
    }
    expect(await w.services.close.release(ASKER, PERSON, id, basis)).toEqual(already)
    expect(await w.services.close.impact(ASKER, id, 'release')).toEqual(already)
    expect(w.store.commits()).toBe(released)
    expect(valueOf(await w.services.close.impact(ASKER, id, 'delete')).action).toBe('delete')
  })

  it('answers what was already so when the DRB changed between the reading and the commit', async () => {
    const w = tweaked()
    const id = await w.make('Spring', [])
    const open = valueOf(await w.services.manage.show(ASKER, id)).drb
    w.shown.frozen = open
    valueOf(
      await w.services.close.release(
        ASKER,
        PERSON,
        id,
        valueOf(await w.services.close.impact(ASKER, id, 'release')).basis,
      ),
    )
    expect(await w.services.close.release(ASKER, PERSON, id, 'any')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'already-released',
        reason: 'this DRB is released already',
        next: 'nothing is left to do',
      },
    })
    w.shown.frozen = null
    valueOf(await w.services.close.delete(ASKER, PERSON, id, ''))
    w.shown.frozen = open
    expect(await w.services.close.release(ASKER, PERSON, id, 'any')).toStrictEqual(NOT_FOUND)
  })

  it('refuses an operation through a released DRB as released, and one through a DRB not there as not found', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, id, basis))
    expect(await operate(w, id, 'drafts.write')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'released',
        reason: 'this DRB was released: nothing is done through it any more',
        next: expect.any(String),
      },
    })
    expect((await operate(w, 'drb_nothere0', 'drafts.write')).kind).toBe('refused')
    expect(JSON.stringify(await operate(w, 'drb_nothere0', 'drafts.write'))).toContain('not-found')
  })

  it('deletes a released DRB that had operations without a basis, takes nothing more from it and keeps what the operation owes', async () => {
    const w = world()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    valueOf(await operate(w, id, 'drafts.write'))
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, id, basis))
    await w.store.dropOutbox(TENANT, `closed:${id}`)
    const graph = w.store.facts(TENANT).graph
    const deleted = valueOf(await w.services.close.delete(ASKER, PERSON, id, 'whatever'))
    expect(deleted.pending).toEqual([])
    expect(deleted.drb.definition).toEqual({
      revision: 1,
      title: '',
      purpose: '',
      scope: '',
      members: [],
      sleep: { kind: 'never', reason: 'no sleep policy was given' },
    })
    expect(w.store.facts(TENANT).graph).toBe(graph + 1)
    const outbox = await w.store.outbox(TENANT)
    expect(outbox.kind === 'read' && outbox.value.map(item => item.id)).toEqual([
      `operation:${id}:2`,
      `unsub:${id}`,
    ])
  })
})

describe('what a close does to the members', () => {
  const flaky = { stuck: true }
  const flakyKind = {
    ...directoryKind(),
    settle: async () =>
      flaky.stuck
        ? ({ state: 'basis-unavailable', reason: 'busy' } as const)
        : ({ state: 'done' } as const),
  }

  it('lets the kind of each member finish, keeps what did not finish until it does, and never asks a kind of a DRB member', async () => {
    const w = world(['/hidden'], { kinds: { flaky: flakyKind } })
    const id = await w.make('Spring', [['it', { kind: 'flaky', identity: 'x' }]])
    const events = async () => {
      const read = await w.store.pendingOf(TENANT, id)
      return read.kind === 'read' ? read.value.map(each => each.event).sort() : null
    }
    expect(valueOf(await w.services.close.sleep(ASKER, PERSON, id)).pending).toEqual(['it'])
    expect(await events()).toEqual(['sleep'])
    expect(valueOf(await w.services.close.wake(ASKER, PERSON, id)).pending).toEqual(['it'])
    expect(await events()).toEqual(['sleep', 'wake'])
    flaky.stuck = false
    expect(valueOf(await w.services.close.sleep(ASKER, PERSON, id)).pending).toEqual([])
    expect(await events()).toEqual(['wake'])
    expect(valueOf(await w.services.close.wake(ASKER, PERSON, id)).pending).toEqual([])
    expect(await events()).toEqual([])
    flaky.stuck = true
  })

  it('names a member whose kind did not answer, and asks no DRB member', async () => {
    const w = world()
    const other = await w.make('other', [])
    const id = await w.make('Spring', [
      ['odd', { kind: 'broken', identity: 'b' }],
      ['all of other', inner(other)],
    ])
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    expect(valueOf(await w.services.close.release(ASKER, PERSON, id, basis)).pending).toEqual([
      'odd',
    ])
    const read = await w.store.pendingOf(TENANT, id)
    expect(
      read.kind === 'read' && read.value.map(each => [each.member, each.event, each.reason]),
    ).toEqual([['m1', 'release', 'its kind did not answer']])
  })

  it('refuses a sleep of a released DRB', async () => {
    const w = world()
    const id = await w.make('Spring', [])
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, id, basis))
    expect(await w.services.close.sleep(ASKER, PERSON, id)).toEqual({
      kind: 'refused',
      refusal: {
        code: 'released',
        reason: 'this DRB was released: nothing is done through it any more',
        next: 'derive makes a new one from it; show reads what it was',
      },
    })
  })
})

describe('closing at the store', () => {
  it('refuses a DRB that is not there, and a stale confirmation even when it is empty', async () => {
    const w = world()
    const command = {
      action: 'release',
      id: 'drb_zzzzzzzz' as DrbId,
      confirmed: '',
      current: '',
      seenSeq: 0,
      unsettled: [],
      keeps: [],
      by: PERSON,
      at: AT,
    } as const
    expect(await w.store.close(TENANT, command)).toEqual({
      kind: 'committed',
      value: NOT_FOUND,
    })
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    valueOf(await operate(w, id, 'drafts.write'))
    expect(await w.store.close(TENANT, { ...command, id, seenSeq: 1 })).toEqual({
      kind: 'committed',
      value: {
        kind: 'refused',
        refusal: {
          code: 'impact-changed',
          reason: 'an operation was started through it since the impact was read',
          next: 'read the impact again and confirm the new basis',
        },
      },
    })
  })

  it('writes the record of what happened around a DRB only while it is there, and of use, handoff and the call of an operation only while it is in use', async () => {
    const w = world()
    const id = await w.make('Spring', [])
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, id, basis))
    const note = async (what: Parameters<typeof w.store.note>[1]['what']) => {
      const answer = await w.store.note(TENANT, { drb: id, by: AGENT, at: AT, what })
      return answer.kind === 'committed'
        ? answer.value.kind === 'refused'
          ? answer.value.refusal.code
          : answer.value.kind
        : answer.kind
    }
    expect(await note({ kind: 'used', consumer: 's' })).toBe('released')
    expect(await note({ kind: 'handoff', to: 's', input: 'i' })).toBe('released')
    expect(await note({ kind: 'call', of: 1, call: 'call-9' })).toBe('released')
    expect(await note({ kind: 'no-call', of: 1, reason: 'not made' })).toBe('released')
    expect(await note({ kind: 'left', consumer: 's' })).toBe('noted')
  })
})

describe('doing through a DRB: the answers', () => {
  const setup = async () => {
    const w = world()
    const inside = await w.make('inner', [['notes', dir('/notes')]])
    const id = await w.make('Spring', [
      ['materials', dir('/root', 'materials')],
      ['drafts', dir('/root/drafts')],
      ['more', inner(inside)],
      ['twin', dir('/a')],
      ['twin', dir('/b')],
    ])
    const run = (operation: string, request: string | null = null, path = 'a') =>
      w.services.operate.do(ASKER, AGENT, { drb: id, operation, input: { path }, request })
    const history = async () =>
      valueOf(await w.services.manage.history(ASKER, id, 1, 20)).map(entry => entry.what)
    return { ...w, id, inside, run, history }
  }
  const unknown = (reason: string) => ({
    kind: 'refused',
    refusal: {
      code: 'unknown-member',
      reason,
      next: 'show lists the members and what each can do',
    },
  })

  it('says the whole of each refusal, with what is wrong and what to do next', async () => {
    const w = await setup()
    expect(await w.run('drafts')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'invalid-operation',
        reason: 'an operation is written <member>.<operation>',
        next: 'show lists the members and what each can do',
      },
    })
    expect(await w.run('nobody.write')).toEqual(unknown('no member "nobody"'))
    expect(await w.run('twin.write')).toEqual(unknown('"twin" names several members'))
    expect(await w.run('more/nobody.search')).toEqual(unknown('no member "nobody"'))
    expect(await w.run('more.search')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'unsupported',
        reason: 'name one of its members by path',
        next: 'show lists the members and what each can do',
      },
    })
    expect(await w.run('drafts.fly')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'unknown-operation',
        reason: 'this member has no operation "fly"',
        next: 'show lists the members and what each can do',
      },
    })
    expect(await w.run('drafts.write', null, '../materials/x')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'out-of-scope',
        reason: 'outside',
        next: 'give what this operation takes, as show lists its parameters, and stay within what this member covers',
      },
    })
    expect(await w.run('drafts.send')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'request-required',
        reason: 'this operation has an effect outside: it takes a request key',
        next: 'give request: your own id of this one act, the same again when you ask what became of it',
      },
    })
    expect(w.ports.calls).toEqual([])
  })

  it('names an operation by its last dot, and refuses one with nothing before or after it', async () => {
    const w = await setup()
    for (const operation of ['drafts.', '.write', '.', 'a//b.write', '/.write'])
      expect(codeOf(await w.run(operation)), operation).toBe('invalid-operation')
  })

  it('answers an operation that is not written right before it reads anything, and reads the DRBs before it goes on', async () => {
    const w = tweaked()
    const id = await w.make('Spring', [['drafts', dir('/drafts')]])
    w.down.add('live')
    expect(codeOf(await operate(w, id, 'drafts'))).toBe('invalid-operation')
    expect(await operate(w, id, 'drafts.write')).toEqual({
      kind: 'basis-unavailable',
      reason: 'the DRB storage cannot be read now',
    })
  })

  it('says a member is not there when its DRB was deleted, and not reachable when it was released', async () => {
    const w = await setup()
    const basis = valueOf(await w.services.close.impact(ASKER, w.inside, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, w.inside, basis))
    expect(await w.run('more/notes.search')).toEqual(unknown('that member is not reachable now'))
    valueOf(await w.services.close.delete(ASKER, PERSON, w.inside, ''))
    expect(await w.run('more/notes.search')).toEqual(unknown('no member "notes"'))
  })

  it('answers a request key by what it first was: a refused call as not made, the same key of another input as a conflict', async () => {
    const w = await setup()
    w.ports.answerCalls(() => ({ kind: 'refused', reason: 'the person said no' }))
    expect(await w.run('drafts.send', 'k1')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'refused-by-tool',
        reason: 'the person said no',
        next: 'The gate of that tool decides this, not the DRB',
      },
    })
    w.ports.answerCalls(() => ({
      kind: 'refused',
      reason: 'no programs',
      next: 'call it yourself',
    }))
    expect(await w.run('drafts.send', 'k2')).toEqual({
      kind: 'refused',
      refusal: { code: 'refused-by-tool', reason: 'no programs', next: 'call it yourself' },
    })
    expect(await w.run('drafts.send', 'k1')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'not-made',
        reason: 'the call of this request was not made',
        next: 'use a new request key to do it',
      },
    })
    expect(await w.run('drafts.send', 'k1', 'other')).toEqual({
      kind: 'refused',
      refusal: {
        code: 'request-conflict',
        reason: 'this request key was used for another operation or another input',
        next: 'use a new request key for a new intent; history shows what the old one did',
      },
    })
  })

  it('records a call that is not known by its id when it has one, and finds it again by the key', async () => {
    const w = await setup()
    w.ports.answerCalls(() => ({ kind: 'unknown', call: 'call-x' }))
    expect(await w.run('drafts.send', 'k1')).toEqual({ kind: 'unknown' })
    expect((await w.history()).slice(1)).toEqual([{ kind: 'call', of: 2, call: 'call-x' }])
    expect(await w.run('drafts.send', 'k1')).toEqual({
      kind: 'done',
      value: { call: 'call-x', result: { outcomeOf: 'call-x', ended: true }, recalled: true },
    })
  })

  it('says unavailable when the tool says so, and writes that no call was made', async () => {
    const w = await setup()
    w.ports.answerCalls(() => ({ kind: 'unavailable', reason: 'the gate is down' }))
    expect(await w.run('drafts.send', 'k1')).toEqual({
      kind: 'basis-unavailable',
      reason: 'the gate is down',
    })
    expect((await w.history()).slice(1)).toEqual([
      { kind: 'no-call', of: 2, reason: 'the gate is down' },
    ])
  })

  it('does not know what a recalled call came to when the tool execution cannot say', async () => {
    const w = await setup()
    valueOf(await w.run('drafts.send', 'k1'))
    const calls = w.ports.ports().programCalls!
    ;(calls as { outcome: unknown }).outcome = async () => ({ kind: 'unavailable', reason: 'away' })
    expect(await w.run('drafts.send', 'k1')).toEqual({ kind: 'unknown' })
  })

  it('does nothing when the program-call port is not adapted or the record did not commit', async () => {
    const w = await setup()
    w.ports.without('programCalls')
    const commits = w.store.commits()
    expect(await w.run('drafts.write')).toEqual({
      kind: 'basis-unavailable',
      reason: 'nothing adapts the port "program-calls" of DRB now',
    })
    expect(w.store.commits()).toBe(commits)
    w.ports.without()
    w.store.failNext('rolled-back')
    expect(await w.run('drafts.write')).toEqual({
      kind: 'basis-unavailable',
      reason: 'the DRB storage did not commit',
    })
    w.store.failNext('unknown')
    expect(await w.run('drafts.write')).toEqual({ kind: 'unknown' })
    expect(w.ports.calls).toEqual([])
  })

  it('keeps a request key to the DRB it was given for, and stores none for an operation without one', async () => {
    const w = world()
    const first = await w.make('one', [['drafts', dir('/drafts')]])
    const second = await w.make('two', [['drafts', dir('/drafts')]])
    const kept = w.store.facts(TENANT).requests.size
    valueOf(await operate(w, first, 'drafts.write'))
    expect(w.store.facts(TENANT).requests.size).toBe(kept)
    const one = valueOf(await operate(w, first, 'drafts.send', 'k'))
    const two = valueOf(await operate(w, second, 'drafts.send', 'k'))
    expect([one.recalled, two.recalled, w.ports.calls.length]).toEqual([false, false, 3])
    expect(w.store.facts(TENANT).requests.size).toBe(kept + 2)
  })
})

describe('who makes the one call of an operation', () => {
  it('is the caller that brings its own means, and the port of the deployment only for one that brings none', async () => {
    const w = world()
    const id = await w.make('book', [['drafts', dir('/drafts')]])
    const doing = { drb: id, operation: 'drafts.write', input: { path: 'a' }, request: null }
    const mine: unknown[] = []
    const done = await w.services.operate.do(ASKER, AGENT, doing, async (target, args) => {
      mine.push([target, args])
      return { kind: 'called', call: 'child-1', result: { wrote: 'a' } }
    })
    expect(done).toEqual({
      kind: 'done',
      value: { call: 'child-1', result: { wrote: 'a' }, recalled: false },
    })
    expect(mine).toEqual([[{ tool: 'Files', command: 'write' }, { path: '/drafts/a' }]])
    expect(w.ports.calls).toEqual([])
    valueOf(await w.services.operate.do(ASKER, AGENT, doing))
    expect(w.ports.calls).toHaveLength(1)
  })

  it('makes no call and records nothing when the caller brings none and the deployment adapts none', async () => {
    const w = world()
    const id = await w.make('book', [['drafts', dir('/drafts')]])
    w.ports.without('programCalls')
    const doing = { drb: id, operation: 'drafts.write', input: { path: 'a' }, request: 'r1' }
    expect(await w.services.operate.do(ASKER, AGENT, doing)).toEqual({
      kind: 'basis-unavailable',
      reason: 'nothing adapts the port "program-calls" of DRB now',
    })
    expect(valueOf(await w.services.close.impact(ASKER, id, 'release')).impact.unsettled).toEqual(
      [],
    )
    const own = async () => ({ kind: 'unknown', call: 'child-9' }) as const
    expect(await w.services.operate.do(ASKER, AGENT, doing, own)).toEqual({ kind: 'unknown' })
    // The same request again, with no port to read the outcome of that call: still not known, never made twice.
    let again = 0
    const counted = async () => {
      again += 1
      return { kind: 'called', call: 'child-10', result: null } as const
    }
    expect(await w.services.operate.do(ASKER, AGENT, doing, counted)).toEqual({ kind: 'unknown' })
    expect(again).toBe(0)
  })
})

describe('what an event of a DRB is about', () => {
  it('names the DRBs in use that reach it at the commit, nearest first and each once, and no released one', async () => {
    const w = world()
    const leaf = await w.make('leaf', [['drafts', dir('/drafts')]])
    const left = await w.make('left', [['leaf', inner(leaf)]])
    const right = await w.make('right', [['leaf', inner(leaf)]])
    const top = await w.make('top', [
      ['left', inner(left)],
      ['right', inner(right)],
    ])
    const gone = await w.make('gone', [['leaf', inner(leaf)]])
    const basis = valueOf(await w.services.close.impact(ASKER, gone, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, gone, basis))
    valueOf(await operate(w, leaf, 'drafts.write'))
    const outbox = await w.store.outbox(TENANT)
    const operation =
      outbox.kind === 'read' ? outbox.value.find(each => each.kind === 'operation') : null
    expect(operation).toEqual({
      id: `operation:${leaf}:2`,
      kind: 'operation',
      drb: leaf,
      seq: 2,
      by: AGENT,
      member: ['m1'],
      operation: 'write',
      call: 'call-1',
      at: expect.any(String),
      outers: [left, right, top],
    })
    const released = valueOf(await w.services.close.impact(ASKER, leaf, 'release')).basis
    valueOf(await w.services.close.release(ASKER, PERSON, leaf, released))
    const after = await w.store.outbox(TENANT)
    const lives =
      after.kind === 'read' ? after.value.filter(each => each.kind === 'member-life') : []
    expect(lives.map(each => [each.holder, each.outers])).toEqual([
      [left, [top]],
      [right, [top]],
    ])
  })
})
