import { describe, expect, it } from 'vitest'
import { identitiesOf } from '@omne-harness/schedule-session'
import { jobOf, OWNER, TENANT, workOf, world } from './world.ts'

const OLD = 'session-9'
const NEXT = 'session-10'
const there = (sessionRef: string) => workOf({ session: { mode: 'existing', sessionRef } })
const job = (sessionRef = OLD) => jobOf({ work: there(sessionRef) })
const BUSY = 'the session is busy'

function handedOff() {
  const w = world()
  w.open(OLD)
  w.handsOff(OLD, NEXT)
  return w
}

describe('a Job aimed at a session that handed its work on', () => {
  it.each([OLD, NEXT])(
    'aimed at %s it runs in the session that goes on, and is recorded under the work: the session before gets nothing',
    async aimed => {
      const w = handedOff()
      w.arrives(NEXT, { pending: 0 })
      w.at(OLD, { usable: false })
      expect(await w.existing.accepts?.(there(aimed), OWNER)).toEqual({ kind: 'accepted' })
      expect(await w.existing.check(job(aimed))).toEqual({ kind: 'ready' })
      expect(await w.existing.start(job(aimed))).toMatchObject({
        kind: 'started',
        executionRef: OLD,
      })
      w.at(NEXT, { run: 'run-2', pending: 0 })
      expect(await w.existing.inspect(job(aimed))).toEqual({ kind: 'running', executionRef: OLD })
      await w.existing.requestStop(job(aimed), 'graceful')
      expect(w.stopped).toMatchObject([{ tenant: TENANT, session: NEXT, run: 'run-2' }])
    },
  )

  it('waits for the session that goes on to be quiet, not for the one before', async () => {
    const w = handedOff()
    w.arrives(NEXT, { run: 'run-2', pending: 0 })
    expect(await w.existing.start(job())).toMatchObject({ reason: BUSY, busy: true })
    w.at(OLD, { run: 'run-1' })
    w.at(NEXT, { run: null })
    expect(await w.existing.start(job())).toMatchObject({ kind: 'started' })
  })

  it('is refused by the state of the session that goes on: one archived takes no work', async () => {
    const w = handedOff()
    w.arrives(NEXT, { usable: false, pending: 0 })
    expect(await w.existing.start(job())).toMatchObject({ kind: 'notStarted', recoverable: false })
  })

  it('is not known, never refused, while the session that goes on is not created yet', async () => {
    const w = handedOff()
    expect(await w.existing.accepts?.(there(OLD), OWNER)).toMatchObject({ kind: 'unknown' })
    expect(await w.existing.check(job())).toMatchObject({ kind: 'unknown' })
    expect(await w.existing.start(job())).toMatchObject({ kind: 'unknown' })
  })
})

describe('a Job whose session hands its work on while the Job runs', () => {
  const later = jobOf({ executionRef: identitiesOf(jobOf())?.session ?? '' })
  async function going() {
    const w = world()
    await w.executor.start(jobOf())
    const first = w.session()
    w.move({ run: null, pending: 0 })
    w.handsOff(first, NEXT)
    return { w, first }
  }

  it('is neither ended nor gone between the handoff and the creation: its goal is not aborted', async () => {
    const { w } = await going()
    expect(await w.executor.inspect(later)).toMatchObject({ kind: 'unknown' })
    expect((await w.goal())?.state.status).toBe('active')
  })

  it('goes on in the next session, and ends as its goal ends once that session is quiet', async () => {
    const { w, first } = await going()
    w.arrives(NEXT)
    expect(await w.executor.inspect(later)).toEqual({ kind: 'running', executionRef: first })
    w.at(NEXT, { run: 'run-2', pending: 0 })
    w.ended({ kind: 'achieved' })
    expect(await w.executor.inspect(later)).toMatchObject({ kind: 'running' })
    w.at(NEXT, { run: null })
    expect(await w.executor.inspect(later)).toMatchObject({ kind: 'ended', report: 'succeeded' })
  })

  it('a stop reaches the run of the next session: not known until that run is there to stop', async () => {
    const { w } = await going()
    expect(await w.executor.requestStop(later, 'graceful')).toMatchObject({ kind: 'unknown' })
    expect((await w.goal())?.state).toMatchObject({ outcome: { kind: 'cancelled' } })
    w.arrives(NEXT)
    expect(await w.executor.requestStop(later, 'graceful')).toMatchObject({ kind: 'unknown' })
    w.at(NEXT, { run: 'run-2', pending: 0 })
    expect(await w.executor.requestStop(later, 'graceful')).toEqual({ kind: 'sent' })
    expect(w.stopped).toMatchObject([{ session: NEXT, run: 'run-2' }])
    w.at(NEXT, { run: null })
    expect(await w.executor.inspect(later)).toMatchObject({ kind: 'ended', report: 'stopped' })
  })
})
