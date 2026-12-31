// @module-tag slow
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { advanceJob, type DispatchStore, type JobEvent } from '@omne-harness/schedule'
import { definition as reminder } from '../storage/data.ts'
import { dispatchWorld, everyMinute, MINUTE } from './world.ts'

const JOB_A = randomUUID()
const JOB_B = randomUUID()
const settle = () => new Promise(resolve => setImmediate(resolve))

async function world() {
  const w = await dispatchWorld({ programs: {} })
  let store: DispatchStore | undefined
  const dispatcher = w.dispatcher(undefined, undefined, inner => (store = inner))
  if (store === undefined) throw new Error('store expected')
  const held: DispatchStore = store
  const at = () => new Date(w.time.source.now()).toISOString() as never
  const notices = (jobId?: string) =>
    w
      .rows(
        `SELECT job_id, event, state, notice FROM sc_job_notices${jobId === undefined ? '' : ` WHERE job_id = '${jobId}'`} ORDER BY job_id, event`,
      )
      .map(row => [row['job_id'], row['event'], row['state'], JSON.parse(String(row['notice']))])
  const job = (jobId: string) =>
    String(w.rows(`SELECT job FROM sc_jobs WHERE job_id = '${jobId}'`)[0]?.['job'])
  const step = async (jobId: string, event: JobEvent) => {
    const current = await held.job(jobId as never)
    if (current.kind !== 'ok' || current.value === null) throw new Error('job expected')
    const moved = advanceJob(current.value.facts, event)
    if (moved.kind !== 'move') throw new Error(JSON.stringify(moved))
    const owner = (await import('../storage/data.ts')).context.owner
    return held.commit({
      kind: 'step',
      owner,
      jobId: jobId as never,
      revision: current.value.revision,
      event,
      next: moved.next,
      at: at(),
    })
  }
  const direct = async (jobId: string) => {
    const owner = (await import('../storage/data.ts')).context.owner
    const done = await held.commit({
      kind: 'direct',
      owner,
      jobId: jobId as never,
      work: { kind: 'program', programRef: 'probe', input: {} },
      at: at(),
      by: 'human',
    })
    if (done.kind !== 'committed') throw new Error(JSON.stringify(done))
  }
  return { w, store: held, dispatcher, at, notices, job, step, direct }
}

const pending = (at: string, reason: string | null = null) => ({
  at,
  reason,
  ref: null,
  refusal: null,
})

describe(
  'a Job tells each event once, kept apart from how its work ended',
  { tags: ['slow'], timeout: 300_000 },
  () => {
    it('an execution Job that starts and fails has a started and a failed event, each written with its step', async () => {
      const t = await world()
      try {
        const t0 = t.at()
        await t.direct(JOB_A)
        expect(t.notices()).toEqual([])
        await t.step(JOB_A, { kind: 'startIntent' })
        expect(t.notices()).toEqual([])
        await t.step(JOB_A, { kind: 'taken', executionRef: 'run-a', running: true })
        expect(t.notices()).toEqual([[JOB_A, 'started', 'pending', pending(t0)]])
        t.w.time.advance(1000)
        const t1 = t.at()
        await t.step(JOB_A, { kind: 'ended', report: 'failed', result: false, reason: 'broke' })
        expect(t.notices()).toEqual([
          [JOB_A, 'failed', 'pending', pending(t1, 'broke')],
          [JOB_A, 'started', 'pending', pending(t0)],
        ])
        const owner = (await import('../storage/data.ts')).context.owner
        const read = await t.store.pending(t.at(), 10)
        if (read.kind !== 'ok') throw new Error('pending expected')
        expect(read.value.notices).toEqual([
          {
            notice: {
              owner,
              jobId: JOB_A,
              scheduleId: null,
              label: null,
              event: 'started',
              at: t0,
              reason: null,
              content: null,
              session: null,
            },
            facts: { state: 'pending', ref: null, refusal: null },
          },
          {
            notice: {
              owner,
              jobId: JOB_A,
              scheduleId: null,
              label: null,
              event: 'failed',
              at: t1,
              reason: 'broke',
              content: null,
              session: null,
            },
            facts: { state: 'pending', ref: null, refusal: null },
          },
        ])
        const before = t.job(JOB_A)
        const from = { state: 'pending', ref: null, refusal: null } as const
        const handed = { state: 'handed', ref: 'notice-1', refusal: null } as const
        const base = {
          kind: 'notice',
          owner,
          jobId: JOB_A as never,
          event: 'failed',
          at: t.at(),
        } as const
        expect(await t.store.commit({ ...base, from: handed, next: handed })).toEqual({
          kind: 'stale',
        })
        expect(
          await t.store.commit({ ...base, from: { ...from, state: 'unknown' }, next: handed }),
        ).toEqual({ kind: 'stale' })
        expect(await t.store.commit({ ...base, from, next: handed })).toEqual({
          kind: 'committed',
          replayed: false,
        })
        expect(t.job(JOB_A)).toBe(before)
        expect(t.notices()).toEqual([
          [JOB_A, 'failed', 'handed', { ...pending(t1, 'broke'), ref: 'notice-1' }],
          [JOB_A, 'started', 'pending', pending(t0)],
        ])
        expect(await t.store.commit({ ...base, from, next: handed })).toEqual({ kind: 'stale' })
        const detail = await t.w
          .facet(t.dispatcher)
          .get((await import('../storage/data.ts')).context, { jobId: JOB_A as never })
        expect(detail.kind === 'ok' ? detail.value.notices : detail).toEqual([
          { event: 'started', state: 'pending', at: t0, ref: null, refusal: null },
          { event: 'failed', state: 'handed', at: t1, ref: 'notice-1', refusal: null },
        ])
      } finally {
        await t.dispatcher.close()
        await t.w.close()
      }
    })

    it('a Job blocked twice tells it once', async () => {
      const t = await world()
      try {
        const t0 = t.at()
        await t.direct(JOB_B)
        await t.step(JOB_B, { kind: 'startIntent' })
        await t.step(JOB_B, { kind: 'notStarted', recoverable: true, reason: 'away' })
        await t.step(JOB_B, { kind: 'startIntent' })
        await t.step(JOB_B, { kind: 'notStarted', recoverable: true, reason: 'still away' })
        expect(t.notices()).toEqual([[JOB_B, 'blocked', 'pending', pending(t0, 'away')]])
      } finally {
        await t.dispatcher.close()
        await t.w.close()
      }
    })

    it('a reminder is due in the commit that accepts it, and handing it over settles its Job', async () => {
      const t = await world()
      try {
        const id = await t.w.create(everyMinute({ purpose: reminder.purpose }), 'reminder')
        await t.dispatcher.round()
        t.w.time.advance(MINUTE)
        await t.dispatcher.round()
        await settle()
        const [row] = t.w.jobs(id)
        const jobId = String(row?.['job_id'])
        const due = t.notices(jobId)
        expect(due.map(item => item.slice(0, 3))).toEqual([[jobId, 'due', 'pending']])
        const read = await t.store.pending(t.at(), 10)
        if (read.kind !== 'ok') throw new Error('pending expected')
        expect(read.value.notices.map(item => [item.notice.label, item.notice.content])).toEqual([
          ['Every minute', reminder.purpose.kind === 'reminder' ? reminder.purpose.content : null],
        ])
        const owner = (await import('../storage/data.ts')).context.owner
        expect(t.w.rows(`SELECT count(*) AS n FROM sc_jobs WHERE state <> 'concluded'`)).toEqual([
          { n: 1 },
        ])
        const done = await t.store.commit({
          kind: 'notice',
          owner,
          jobId: jobId as never,
          event: 'due',
          from: { state: 'pending', ref: null, refusal: null },
          next: { state: 'handed', ref: 'notice-due', refusal: null },
          at: t.at(),
        })
        expect(done).toEqual({ kind: 'committed', replayed: false })
        const settled = JSON.parse(t.job(jobId))
        expect([settled.summary.body, t.w.jobs(id).map(job => job['state'])]).toEqual([
          {
            kind: 'notification',
            notificationIntentId: `${jobId}:notification`,
            notificationId: 'notice-due',
            primaryOutcome: 'durableAvailable',
            durableAvailableReceiptRef: `${jobId}:due`,
          },
          ['concluded'],
        ])
      } finally {
        await t.dispatcher.close()
        await t.w.close()
      }
    })

    it('a reminder whose notice is unknown stays open, and one refused ends failed with the reason', async () => {
      const t = await world()
      try {
        const id = await t.w.create(everyMinute({ purpose: reminder.purpose }), 'reminder')
        await t.dispatcher.round()
        t.w.time.advance(MINUTE)
        await t.dispatcher.round()
        await settle()
        const jobId = String(t.w.jobs(id)[0]?.['job_id'])
        const owner = (await import('../storage/data.ts')).context.owner
        const pending = { state: 'pending', ref: null, refusal: null } as const
        const unknown = { state: 'unknown', ref: null, refusal: null } as const
        const refused = { state: 'refused', ref: null, refusal: 'not-permitted' } as const
        const move = (
          from: typeof pending | typeof unknown,
          next: typeof unknown | typeof refused,
        ) =>
          t.store.commit({
            kind: 'notice',
            owner,
            jobId: jobId as never,
            event: 'due',
            from,
            next,
            at: t.at(),
          })
        const seen = () => {
          const { summary, reason, run } = JSON.parse(t.job(jobId))
          const state = t.w.jobs(id).map(job => job['state'])
          return [
            summary.body.primaryOutcome,
            summary.body.notificationId,
            reason,
            run.endedAt !== null,
            state,
          ]
        }
        expect(await move(pending, unknown)).toEqual({ kind: 'committed', replayed: false })
        expect(seen()).toEqual(['unknown', null, null, false, ['accepted']])
        expect(await move(unknown, refused)).toEqual({ kind: 'committed', replayed: false })
        expect(seen()).toEqual(['failed', null, 'not-permitted', true, ['concluded']])
        expect(t.notices(jobId).map(item => item.slice(1, 3))).toEqual([['due', 'refused']])
      } finally {
        await t.dispatcher.close()
        await t.w.close()
      }
    })

    it('replace: the Job it stops ends cancelled and says so once, after it said it started', async () => {
      const w = await dispatchWorld({
        programs: {
          probe: {
            name: 'probe',
            run: (_input, { signal }) =>
              new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => reject(new Error('stopped')))
              }),
          },
        },
      })
      const dispatcher = w.dispatcher()
      try {
        const base = everyMinute()
        if (base.purpose.kind !== 'execution') throw new Error('execution expected')
        const id = await w.create(
          { ...base, purpose: { ...base.purpose, overlap: 'replace' } },
          'replace',
        )
        await dispatcher.round()
        for (const _ of [1, 2]) {
          w.time.advance(MINUTE)
          await dispatcher.round()
          await settle()
        }
        for (const _ of [1, 2, 3]) {
          await settle()
          await dispatcher.round()
        }
        const [first, second] = w.jobs(id).map(job => String(job['job_id']))
        const events = (jobId: string | undefined) =>
          w
            .rows(`SELECT event FROM sc_job_notices WHERE job_id = '${jobId}' ORDER BY event`)
            .map(row => row['event'])
        expect([events(first), events(second)]).toEqual([['cancelled', 'started'], ['started']])
      } finally {
        await dispatcher.close()
        await w.close()
      }
    })
  },
)
