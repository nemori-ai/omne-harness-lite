import { describe, expect, it } from 'vitest'
import type { BatchToHand, PortRead } from '@omne-harness/goal'
import {
  sourceRequestIdentities,
  type SessionId,
  type SessionPlace,
} from '@omne-harness/session-contract'
import {
  CLOSE_LOOKS,
  CLOSE_WAIT_MS,
  createSessionExamining,
  EXAMINER_REUSE_MS,
  GOAL_SOURCES,
  type Called,
  type ExaminerCalls,
  type PlaceCheck,
} from '../src/index.ts'
import {
  failure,
  LEGAL_TENANT,
  NOWHERE,
  page,
  result,
  SESSION,
  TENANT,
  work,
  world,
} from './world.ts'

const BATCH = 'examine/1/1/call-1'
const BRIEF = `Batch: ${BATCH}\n\nExamine each of these criteria yourself.`
const EXAMINED = { id: 'A2', evidence: { kind: 'examination', method: '走一局' } } as const
const batchOf = (change: Partial<BatchToHand> = {}): BatchToHand => ({
  session: SESSION,
  request: BATCH,
  examiner: null,
  where: '/work',
  brief: BRIEF,
  criteria: [EXAMINED],
  ...change,
})
const idsOf = (request = BATCH, session?: string) =>
  sourceRequestIdentities({
    tenant: LEGAL_TENANT,
    source: GOAL_SOURCES.examine,
    request: `${SESSION}/${request}`,
    ...(session === undefined ? {} : { session: session as SessionId }),
  })

function examiners() {
  const w = world()
  const made: [string, Record<string, unknown>][] = []
  const state = {
    create: { ok: null } as Called<unknown> | Error,
    reminder: { kind: 'read', value: '17' } as PortRead<string | null> | Error,
  }
  const clock = { now: 1_000_000 }
  const place = { check: null as PortRead<PlaceCheck> | Error | null }
  const checked: SessionPlace[] = []
  const own: ExaminerCalls = {
    async checkPlace(input) {
      checked.push(input.place)
      if (place.check instanceof Error) throw place.check
      return place.check ?? { kind: 'read', value: { kind: 'usable', place: input.place } }
    },
    async create(input) {
      made.push(['create', input])
      if (state.create instanceof Error) throw state.create
      return state.create
    },
    async cancelRun(input) {
      made.push(['cancelRun', input])
    },
    async archive(input) {
      made.push(['archive', input])
    },
    async reminderWith(input) {
      made.push(['reminderWith', input])
      if (state.reminder instanceof Error) throw state.reminder
      return state.reminder
    },
  }
  const waited: number[] = []
  const works: (typeof w.state.work)[] = []
  const wait = async (ms: number) => {
    waited.push(ms)
    const next = works.shift()
    if (next !== undefined) w.state.work = next
  }
  const limit = { ms: 600_000 as number | null | Error }
  const limitMs = async () => {
    if (limit.ms instanceof Error) throw limit.ms
    return limit.ms
  }
  const { history } = w
  const open = (calls: Partial<typeof w.calls> = {}) =>
    createSessionExamining(
      { ...w.calls, ...calls, ...own },
      { now: () => clock.now, wait, limitMs, history },
    )
  return {
    ...w,
    made,
    own: state,
    place,
    checked,
    clock,
    open,
    examining: open(),
    waited,
    works,
    limit,
  }
}

describe('a batch handed to a session that examines', () => {
  it('goes into a session of its own, made where the session of the goal works, as a system reminder that is the brief; handed again, it names the same session and the same input', async () => {
    const w = examiners()
    const ids = idsOf()
    expect(ids.session).toMatch(/^[0-9a-f]{64}$/u)
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({
      kind: 'handed',
      examiner: ids.session,
    })
    expect(w.made).toEqual([
      [
        'create',
        { tenant: LEGAL_TENANT, session: ids.session, operation: ids.create, place: NOWHERE },
      ],
    ])
    const sent = idsOf(BATCH, ids.session)
    expect(w.accepted).toHaveLength(1)
    expect(w.accepted[0]).toMatchObject({
      tenant: LEGAL_TENANT,
      session: ids.session,
      operation: sent.accept,
      value: {
        kind: 'ordinary',
        input: sent.input,
        source: 'goal.examine',
        message: { role: 'system_reminder', blocks: [{ kind: 'text', text: BRIEF }] },
      },
    })
    await w.open().hand(TENANT, batchOf())
    expect(w.made[1]).toEqual(w.made[0])
    expect(w.accepted[1]).toEqual(w.accepted[0])
  })

  it('the next batch of the goal goes into the same session while the last one was handed less than a quarter of an hour ago, and into a new one after that or after a restart', async () => {
    const w = examiners()
    const first = idsOf().session
    await w.examining.hand(TENANT, batchOf())
    const NEXT = 'examine/1/1/call-7'
    const next = batchOf({ request: NEXT, examiner: first })
    w.clock.now += EXAMINER_REUSE_MS - 1
    expect(await w.examining.hand(TENANT, next)).toEqual({ kind: 'handed', examiner: first })
    expect(w.made.map(([name]) => name)).toEqual(['create'])
    expect(w.accepted[1]).toMatchObject({
      session: first,
      value: { input: idsOf(NEXT, first).input },
    })
    w.clock.now += EXAMINER_REUSE_MS
    const LATER = 'examine/1/1/call-9'
    const later = idsOf(LATER).session
    expect(await w.examining.hand(TENANT, batchOf({ request: LATER, examiner: first }))).toEqual({
      kind: 'handed',
      examiner: later,
    })
    expect(later).not.toBe(first)
    const restarted = await w.open().hand(TENANT, batchOf({ request: NEXT, examiner: later }))
    expect(restarted).toEqual({ kind: 'handed', examiner: idsOf(NEXT).session })
    expect(EXAMINER_REUSE_MS).toBe(900_000)
  })

  it('each batch that goes into a kept session keeps it warm for the next: the quarter of an hour runs from the last batch, not the first', async () => {
    const w = examiners()
    const first = idsOf().session
    await w.examining.hand(TENANT, batchOf())
    for (const request of ['examine/1/1/call-3', 'examine/1/1/call-5', 'examine/1/1/call-7']) {
      w.clock.now += EXAMINER_REUSE_MS - 1
      const answer = await w.examining.hand(TENANT, batchOf({ request, examiner: first }))
      expect(answer).toEqual({ kind: 'handed', examiner: first })
    }
    expect(w.made.map(([name]) => name)).toEqual(['create'])
  })

  it('a brief that is not known to have gone into a kept session is not known to be handed, and a session nothing went into is not kept warm', async () => {
    const w = examiners()
    const first = idsOf().session
    await w.examining.hand(TENANT, batchOf())
    const NEXT = batchOf({ request: 'examine/1/1/call-7', examiner: first })
    for (const answer of [failure('unavailable'), new Error('down')]) {
      w.state.answer = answer
      expect(await w.examining.hand(TENANT, NEXT)).toEqual({ kind: 'unknown' })
    }
    expect(w.made.map(([name]) => name)).toEqual(['create'])
    const cold = examiners()
    cold.state.answer = failure('unavailable')
    expect(await cold.examining.hand(TENANT, batchOf())).toEqual({ kind: 'unknown' })
    cold.state.answer = { ok: null }
    await cold.examining.hand(TENANT, batchOf({ request: 'examine/1/1/call-7', examiner: first }))
    expect(cold.made.map(([name, input]) => [name, input.session])).toEqual([
      ['create', first],
      ['create', idsOf('examine/1/1/call-7').session],
    ])
  })

  it.each(['archived', 'frozen', 'denied', 'not-found'] as const)(
    'a session that answers %s takes no input any more: a new one is made, and a new one that answers so is refused',
    async kind => {
      const w = examiners()
      const first = idsOf().session
      await w.examining.hand(TENANT, batchOf())
      w.state.answer = failure(kind)
      const NEXT = batchOf({ request: 'examine/1/1/call-7', examiner: first })
      expect(await w.examining.hand(TENANT, NEXT)).toEqual({ kind: 'refused' })
      expect(w.made.map(([name]) => name)).toEqual(['create', 'create'])
      w.own.create = failure(kind)
      expect(await w.open().hand(TENANT, batchOf())).toEqual({ kind: 'refused' })
    },
  )

  it('a kept session that takes no input any more is left for a new one', async () => {
    const w = examiners()
    const first = idsOf().session
    await w.examining.hand(TENANT, batchOf())
    const NEXT = 'examine/1/1/call-7'
    w.state.answer = failure('archived')
    const answer = await w.examining.hand(TENANT, batchOf({ request: NEXT, examiner: first }))
    expect(answer).toEqual({ kind: 'refused' })
    expect(w.made.map(([name, input]) => [name, input.session])).toEqual([
      ['create', first],
      ['create', idsOf(NEXT).session],
    ])
    expect(w.accepted.map(input => input.session)).toEqual([first, first, idsOf(NEXT).session])
  })

  it.each([
    ['is not known to be made', new Error('down'), 'unknown'],
    ['cannot be made now', failure('unavailable'), 'unknown'],
    ['is refused to this tenant', failure('denied'), 'refused'],
    ['is refused as written', failure('invalid'), 'refused'],
  ] as const)('a session that %s: %s, and no brief is sent', async (_name, answer, kind) => {
    const w = examiners()
    w.own.create = answer
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({ kind })
    expect(w.accepted).toEqual([])
  })

  const inDrb = (drb: string, basis = 'in-use@1'): SessionPlace => ({
    ...NOWHERE,
    drb: { drb, basis },
  })
  const workingIn = (creation: SessionPlace) =>
    ({ kind: 'read', value: work({ creation: creation as never, pending: [] }) }) as const

  it('every batch is checked against where the session of the goal works then: the same place keeps the examining session, another place makes a new one there', async () => {
    const w = examiners()
    const first = idsOf().session
    w.state.work = workingIn(inDrb('drb_1'))
    await w.examining.hand(TENANT, batchOf())
    expect(w.made[0]![1]['place']).toEqual(inDrb('drb_1'))
    w.state.works.set(first, workingIn(inDrb('drb_1', 'in-use@0')))
    const SAME = 'examine/1/1/call-3'
    const same = await w.examining.hand(TENANT, batchOf({ request: SAME, examiner: first }))
    expect(same).toEqual({ kind: 'handed', examiner: first })

    w.state.works.set(SESSION, workingIn(inDrb('drb_2')))
    const MOVED = 'examine/1/1/call-5'
    const moved = await w.examining.hand(TENANT, batchOf({ request: MOVED, examiner: first }))
    expect(moved).toEqual({ kind: 'handed', examiner: idsOf(MOVED).session })
    expect(w.made.map(([name, input]) => [name, input['place']])).toEqual([
      ['create', inDrb('drb_1')],
      ['create', inDrb('drb_2')],
    ])
    expect(w.checked).toEqual([inDrb('drb_1'), inDrb('drb_1'), inDrb('drb_2')])
  })

  it('is sealed where the session of the goal is, and one that is not is not used again for it', async () => {
    const w = examiners()
    const first = idsOf().session
    const sealed = { ...inDrb('drb_1'), sealed: true } as const
    w.state.work = workingIn(sealed)
    await w.examining.hand(TENANT, batchOf())
    w.state.works.set(first, workingIn(inDrb('drb_1')))
    const NEXT = 'examine/1/1/call-3'
    const next = await w.examining.hand(TENANT, batchOf({ request: NEXT, examiner: first }))
    expect(next).toEqual({ kind: 'handed', examiner: idsOf(NEXT).session })
    expect(w.made.map(([, input]) => input['place'])).toEqual([sealed, sealed])
  })

  it('a kept examining session that was made without a mark the session of the goal carries now is not used again: the batch goes into a new one', async () => {
    const w = examiners()
    const first = idsOf().session
    const mark = { mark: 'root/api/repo#1', name: 'repo' }
    const marked = { ...inDrb('drb_1'), carried: [mark] as never }
    w.state.work = workingIn(inDrb('drb_1'))
    w.place.check = { kind: 'read', value: { kind: 'usable', place: marked } }
    await w.examining.hand(TENANT, batchOf())
    const again = (request: string) =>
      w.examining.hand(TENANT, batchOf({ request, examiner: first }))
    w.state.works.set(first, workingIn({ ...inDrb('drb_1'), carried: [{ ...mark }] as never }))
    expect(await again('examine/1/1/call-3')).toEqual({ kind: 'handed', examiner: first })
    w.state.works.set(first, workingIn(inDrb('drb_1')))
    const NEXT = 'examine/1/1/call-5'
    expect(await again(NEXT)).toEqual({ kind: 'handed', examiner: idsOf(NEXT).session })
    expect(w.made.map(([name, input]) => [name, input['place']])).toEqual([
      ['create', marked],
      ['create', marked],
    ])
  })

  it('a place no session can be made at refuses the batch with the reason, and one that is not known now leaves it not known: no session is made and no brief is sent', async () => {
    const w = examiners()
    const detail = 'the DRB drb_1: it was released'
    w.place.check = { kind: 'read', value: { kind: 'unusable', detail } }
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({ kind: 'refused', detail })
    for (const check of [{ kind: 'unavailable' } as const, new Error('down')]) {
      w.place.check = check
      expect(await w.examining.hand(TENANT, batchOf())).toEqual({ kind: 'unknown' })
    }
    w.place.check = null
    for (const read of [{ kind: 'unavailable' }, { kind: 'read', value: null }] as const) {
      w.state.work = read
      expect(await w.examining.hand(TENANT, batchOf())).toEqual({ kind: 'unknown' })
    }
    expect([w.made, w.accepted]).toEqual([[], []])
  })

  it('a goal whose session had all its workspaces taken away is not examined anywhere, and nobody is asked for a place', async () => {
    const w = examiners()
    w.state.work = workingIn({ ...NOWHERE, emptied: true })
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({
      kind: 'refused',
      detail: 'the workspaces of the session of the goal were all taken away',
    })
    expect([w.checked, w.made, w.accepted]).toEqual([[], [], []])
  })

  it('a kept examining session whose place is not known now leaves the batch not known', async () => {
    const w = examiners()
    const first = idsOf().session
    await w.examining.hand(TENANT, batchOf())
    w.state.works.set(first, { kind: 'unavailable' })
    const next = batchOf({ request: 'examine/1/1/call-3', examiner: first })
    expect(await w.examining.hand(TENANT, next)).toEqual({ kind: 'unknown' })
    expect(w.accepted).toHaveLength(1)
  })

  it('a session of this batch that is there already, made with other evidence, is used where it works at the same place; at another place the batch is refused and that session let go of', async () => {
    const w = examiners()
    const { session } = idsOf()
    w.state.work = workingIn(inDrb('drb_1', 'in-use@2'))
    w.own.create = failure('conflict')
    w.state.works.set(session, workingIn(inDrb('drb_1', 'in-use@1')))
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({ kind: 'handed', examiner: session })
    w.state.works.set(session, workingIn(inDrb('drb_2')))
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({
      kind: 'refused',
      detail: 'the session of the goal went to work elsewhere while this was being handed over',
    })
    await w.examining.idle()
    const archived = () =>
      w.made.filter(([name]) => name === 'archive').map(([, at]) => at['session'])
    expect(archived()).toEqual([session])
    w.state.works.set(session, { kind: 'unavailable' })
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({ kind: 'unknown' })
    await w.examining.idle()
    expect(archived()).toEqual([session])
  })

  it('a session that is there already takes the brief, though what it was made beside reads otherwise by now', async () => {
    const w = examiners()
    w.own.create = failure('conflict')
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({
      kind: 'handed',
      examiner: idsOf().session,
    })
    expect(w.accepted).toHaveLength(1)
  })

  it('a brief whose sending is not known is not known to be handed; one the new session will not take is refused; a tenant that is none is refused', async () => {
    const w = examiners()
    w.state.answer = new Error('down')
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({ kind: 'unknown' })
    w.state.answer = failure('unavailable')
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({ kind: 'unknown' })
    w.state.answer = failure('archived')
    expect(await w.examining.hand(TENANT, batchOf())).toEqual({ kind: 'refused' })
    expect(await w.examining.hand('no-tenant', batchOf())).toEqual({ kind: 'refused' })
    w.state.answer = { ok: null }
    const NEXT = batchOf({ request: 'examine/1/1/call-7', examiner: idsOf().session })
    await w.examining.hand(TENANT, NEXT)
    expect(w.made.at(-1)?.[0]).toBe('create')
  })
})

describe('what became of the round an examining session gave a batch', () => {
  const out = { session: SESSION, request: BATCH, examiner: 'e'.repeat(64) }
  const active = (initial: readonly string[]) =>
    work({ run: { kind: 'active', run: 'run-3', initial } as never, pending: [] })
  const quiet = () => work({ pending: [], backgroundPlaceholders: [] })

  it('is over once nothing more comes of the session: no run, no input waiting, no call in the background; or the session is gone', async () => {
    const w = examiners()
    const ended = () => w.examining.ended(TENANT, out)
    w.state.work = { kind: 'read', value: quiet() }
    expect(await ended()).toBe('ended')
    w.state.work = { kind: 'read', value: work({ pending: [] }) }
    expect(await ended()).toBe('ended')
    for (const over of [{ lifecycle: 'archived' }, { frozen: {}, pending: ['in-2'] }]) {
      w.state.work = { kind: 'read', value: work(over as never) }
      expect(await ended()).toBe('ended')
    }
    w.state.work = { kind: 'read', value: null }
    expect(await ended()).toBe('ended')
    w.state.work = { kind: 'read', value: active(['in-1']) }
    expect(await w.examining.ended('no-tenant', out)).toBe('ended')
  })

  it('broke off when its last round failed and nothing more comes of it; stopped or done, it is only over', async () => {
    const w = examiners()
    const after = (outcome: string, change: object = {}) => {
      const run = { kind: 'terminal', terminal: { run: 'run-1', outcome } }
      w.state.work = { kind: 'read', value: work({ run, pending: [], ...change } as never) }
      return w.examining.ended(TENANT, out)
    }
    expect(await after('failed')).toBe('broke-off')
    expect(await after('cancelled')).toBe('ended')
    expect(await after('completed')).toBe('ended')
    expect(await after('failed', { lifecycle: 'archived' })).toBe('ended')
  })

  it('is going while a run is, an input waits, or a call is in the background; and is not known while the session cannot be read or no session was named', async () => {
    const w = examiners()
    const ended = () => w.examining.ended(TENANT, out)
    w.state.work = { kind: 'read', value: active(['in-1']) }
    expect(await ended()).toBe('going')
    w.state.work = { kind: 'read', value: work({ pending: ['in-2'] as never }) }
    expect(await ended()).toBe('going')
    const background = { pending: [], backgroundPlaceholders: ['c-1'] } as never
    w.state.work = { kind: 'read', value: work(background) }
    expect(await ended()).toBe('going')
    w.state.work = { kind: 'unavailable' }
    expect(await ended()).toBe('unknown')
    w.state.work = { kind: 'read', value: quiet() }
    expect(await w.examining.ended(TENANT, { ...out, examiner: null })).toBe('unknown')
    const standing = () => Promise.reject(new Error('down'))
    const down = w.open({ work: { ...w.calls.work, standing } })
    expect(await down.ended(TENANT, out)).toBe('unknown')
  })

  it('an examination that takes longer than the tenant allows is stopped, once that is known: its round is then over with nothing handed in', async () => {
    const w = examiners()
    const first = idsOf().session
    await w.examining.hand(TENANT, batchOf())
    const mine = { ...out, examiner: first }
    w.state.work = { kind: 'read', value: active([idsOf(BATCH, first).input]) }
    w.clock.now += 600_000
    expect(await w.examining.ended(TENANT, mine)).toBe('going')
    expect(w.made.map(([name]) => name)).toEqual(['create'])
    w.clock.now += 1
    for (const limit of [null, new Error('down')]) {
      w.limit.ms = limit
      expect(await w.examining.ended(TENANT, mine)).toBe('going')
    }
    expect(w.made.map(([name]) => name)).toEqual(['create'])
    w.limit.ms = 600_000
    expect(await w.examining.ended(TENANT, mine)).toBe('going')
    expect(w.made.at(-1)).toMatchObject(['cancelRun', { session: first, run: 'run-3' }])
    w.made.length = 0
    w.state.work = { kind: 'read', value: work({ pending: ['in-2'] as never }) }
    expect(await w.examining.ended(TENANT, mine)).toBe('going')
    expect(w.made).toEqual([])
    w.state.work = { kind: 'read', value: quiet() }
    expect(await w.examining.ended(TENANT, mine)).toBe('ended')
  })

  it('after a restart how long an examination has taken is counted from the first look at it', async () => {
    const w = examiners()
    w.state.work = { kind: 'read', value: active(['in-1']) }
    expect(await w.examining.ended(TENANT, out)).toBe('going')
    w.clock.now += 600_000
    expect(await w.examining.ended(TENANT, out)).toBe('going')
    expect(w.made).toEqual([])
    w.clock.now += 1
    expect(await w.examining.ended(TENANT, out)).toBe('going')
    expect(w.made.map(([name]) => name)).toEqual(['cancelRun'])
  })

  it('a batch taken back stops the run its brief opened, and no other run', async () => {
    const w = examiners()
    const brief = idsOf(BATCH, out.examiner).input
    w.state.work = { kind: 'read', value: active([brief]) }
    await w.examining.cancel(TENANT, out)
    await w.examining.cancel(TENANT, out)
    expect(w.made).toHaveLength(2)
    expect(w.made[0]).toEqual(w.made[1])
    expect(w.made[0]).toMatchObject([
      'cancelRun',
      { tenant: LEGAL_TENANT, session: out.examiner, run: 'run-3' },
    ])
    expect(w.made[0]?.[1].operation).toMatch(/^sop_[0-9a-f]{64}$/u)
    const other = { ...out, request: 'examine/1/1/call-7' }
    w.state.work = { kind: 'read', value: active([idsOf(other.request, out.examiner).input]) }
    await w.examining.cancel(TENANT, other)
    expect(w.made[2]?.[1].operation).not.toBe(w.made[0]?.[1].operation)
    w.made.length = 0
    w.state.work = { kind: 'read', value: active(['another-input']) }
    await w.examining.cancel(TENANT, out)
    for (const value of [quiet(), work({ pending: ['in-2'] as never }), null]) {
      w.state.work = { kind: 'read', value }
      await w.examining.cancel(TENANT, out)
    }
    w.state.work = { kind: 'unavailable' }
    await w.examining.cancel(TENANT, out)
    await w.examining.cancel(TENANT, { ...out, examiner: null })
    await w.examining.cancel('no-tenant', out)
    expect(w.made).toEqual([])
  })

  it('a goal that lets go of its examining session has it archived once nothing more comes of it, and the next batch goes into a new one', async () => {
    const w = examiners()
    const first = idsOf().session
    await w.examining.hand(TENANT, batchOf())
    w.state.work = { kind: 'read', value: quiet() }
    await w.examining.close(TENANT, first)
    await w.examining.close(TENANT, first)
    await w.examining.idle()
    const archives = w.made.filter(([name]) => name === 'archive')
    expect(archives).toHaveLength(2)
    expect(archives[0]).toEqual(archives[1])
    expect(archives[0]?.[1]).toMatchObject({ tenant: LEGAL_TENANT, session: first })
    expect(w.waited).toEqual([])
    await w.examining.close(TENANT, 'f'.repeat(64))
    await w.examining.idle()
    expect(w.made.at(-1)?.[1].operation).not.toBe(archives[0]?.[1].operation)
    w.made.pop()
    await w.examining.close('no-tenant', first)
    await w.examining.idle()
    expect(w.made.filter(([name]) => name === 'archive')).toHaveLength(2)
    const NEXT = 'examine/1/1/call-7'
    expect(await w.examining.hand(TENANT, batchOf({ request: NEXT, examiner: first }))).toEqual({
      kind: 'handed',
      examiner: idsOf(NEXT).session,
    })
  })

  it('a session let go of from inside its own round is left to end that round first; one that is gone, or cannot be read, is left as it is', async () => {
    const w = examiners()
    const going = { kind: 'read', value: active(['in-1']) } as const
    w.state.work = going
    w.works.push(going, { kind: 'read', value: quiet() })
    await w.examining.close(TENANT, out.examiner)
    expect(w.made).toEqual([])
    await w.examining.idle()
    expect(w.waited).toEqual([CLOSE_WAIT_MS, CLOSE_WAIT_MS])
    expect(w.made.map(([name]) => name)).toEqual(['archive'])
    w.made.length = 0
    for (const work of [{ kind: 'read', value: null }, { kind: 'unavailable' }] as const) {
      w.state.work = work
      await w.examining.close(TENANT, out.examiner)
      await w.examining.idle()
    }
    expect(w.made).toEqual([])
  })

  it('a round that will not end is not waited for without end: the session is archived all the same', async () => {
    const w = examiners()
    w.state.work = { kind: 'read', value: active(['in-1']) }
    await w.examining.close(TENANT, out.examiner)
    await w.examining.idle()
    expect(w.waited).toHaveLength(CLOSE_LOOKS)
    expect(w.made.map(([name]) => name)).toEqual(['archive'])
  })
})

const asking = (callId: string, script: string) => ({
  kind: 'message.assistant',
  payload: {
    message: {
      role: 'assistant',
      blocks: [
        {
          kind: 'tool_call',
          callId,
          name: 'Shell',
          arguments: {
            kind: 'object',
            entries: [
              { key: 'command', value: { kind: 'string', value: 'execute' } },
              { key: 'script', value: { kind: 'string', value: script } },
            ],
          },
        },
      ],
    },
  },
})

describe('the calls an examining session can cite', () => {
  const EXAMINER = 'e'.repeat(64)
  const callsOf = (w: ReturnType<typeof examiners>) => w.examining.calls(TENANT, EXAMINER, BATCH)

  it('are the ones it made after the brief of that batch came in, each by what it ran', async () => {
    const w = examiners()
    w.state.pages = [page([asking('x-1', 'node play.js'), result('x-1')], null)]
    expect(await callsOf(w)).toEqual({
      kind: 'read',
      value: [
        {
          ref: 's1:x-1',
          order: 0,
          tool: 'Shell',
          command: 'node play.js',
          path: null,
          exit: 0,
          output: 'shown: ok',
          writes: false,
        },
      ],
    })
    expect(w.made).toEqual([
      ['reminderWith', { tenant: LEGAL_TENANT, session: EXAMINER, line: `Batch: ${BATCH}` }],
    ])
    expect(w.asked).toEqual([{ after: '17', cursor: null }])
  })

  it('are none when the session never took that brief, and cannot be told while its history cannot be read', async () => {
    const w = examiners()
    w.own.reminder = { kind: 'read', value: null }
    expect(await callsOf(w)).toEqual({ kind: 'read', value: [] })
    expect(w.asked).toEqual([])
    w.own.reminder = { kind: 'unavailable' }
    expect(await callsOf(w)).toEqual({ kind: 'unavailable' })
    w.own.reminder = new Error('down')
    expect(await callsOf(w)).toEqual({ kind: 'unavailable' })
    expect(await w.examining.calls('no-tenant', EXAMINER, BATCH)).toEqual({
      kind: 'read',
      value: [],
    })
    const down = examiners()
    Object.assign(down.history, { calls: () => Promise.reject(new Error('down')) })
    expect(await down.open().calls(TENANT, EXAMINER, BATCH)).toEqual({ kind: 'unavailable' })
  })
})
