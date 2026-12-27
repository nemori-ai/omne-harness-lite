// @module-tag slow
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { advanceJob, handDelivery, type DispatchStore, type JobEvent } from '@omne-harness/schedule'
import { ScheduleWorkSchema } from '@omne-harness/schedule-contract'
import { context } from '../storage/data.ts'
import { dispatchWorld, everyMinute, MINUTE } from './world.ts'

const SERIES = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
const work = (returnTo: string | null, attention = 'silent') =>
  ScheduleWorkSchema.parse({
    kind: 'agent',
    instruction: { purpose: '整理回信' },
    session: {
      mode: 'new',
      agentDefinitionRef: 'coding',
      modes: { permission: 'never', environmentAdoptionRef: 'e', collaboration: 'auto-drive' },
      workspace: null,
    },
    materials: [],
    returnTo: returnTo === null ? null : { kind: 'external', targetRef: returnTo },
    resultPolicy: {
      audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
      publication: { kind: 'provider', providerRef: 'session' },
      resultSeriesId: SERIES,
      attention,
      archive: { kind: 'provider', providerRef: 'drb', targetRef: 'drb_1/成品库' },
    },
  })

async function world() {
  const w = await dispatchWorld({ programs: {} })
  let store: DispatchStore | undefined
  const dispatcher = w.dispatcher(undefined, undefined, inner => (store = inner))
  if (store === undefined) throw new Error('store expected')
  const held: DispatchStore = store
  const { owner } = context
  const at = () => new Date(w.time.source.now()).toISOString() as never
  const rows = () =>
    w
      .rows('SELECT job_id, item, state, delivery FROM sc_job_deliveries ORDER BY job_id, item')
      .map(row => [row['job_id'], row['item'], row['state'], JSON.parse(String(row['delivery']))])
  const step = async (jobId: string, event: JobEvent) => {
    const current = await held.job(jobId as never)
    if (current.kind !== 'ok' || current.value === null) throw new Error('job expected')
    const moved = advanceJob(current.value.facts, event)
    if (moved.kind !== 'move') throw new Error(JSON.stringify(moved))
    const { revision } = current.value
    const command = { kind: 'step', owner, jobId, revision, event, next: moved.next, at: at() }
    return held.commit(command as never)
  }
  const direct = async (jobId: string, returnTo: string | null, attention?: string) => {
    const made = work(returnTo, attention)
    const command = { kind: 'direct', owner, jobId, work: made, at: at(), by: 'agent' }
    const done = await held.commit(command as never)
    if (done.kind !== 'committed') throw new Error(JSON.stringify(done))
  }
  return { w, store: held, dispatcher, owner, at, rows, step, direct }
}

describe(
  'what a concluded Job delivers: publication, return and archive, each its own fact',
  { tags: ['slow'], timeout: 300_000 },
  () => {
    it('writes one pending row per selected item in the commit that concludes the Job, and moves each alone under its operation key', async () => {
      const t = await world()
      const job = randomUUID()
      try {
        await t.direct(job, 'ses_master')
        await t.step(job, { kind: 'startIntent' })
        await t.step(job, { kind: 'taken', executionRef: 'ses_child', running: true })
        expect(t.rows()).toEqual([])
        const t1 = t.at()
        await t.step(job, { kind: 'ended', report: 'succeeded', result: true, reason: '' })
        const result = { ref: job, seriesId: SERIES, scheduledAt: null }
        const row = (carrier: object, target: string | null) => ({
          at: t1,
          carrier,
          target,
          result,
          ref: null,
          refusal: null,
        })
        expect(t.rows()).toEqual([
          [job, 'archive', 'pending', row({ kind: 'archive', ref: 'drb' }, 'drb_1/成品库')],
          [job, 'publication', 'pending', row({ kind: 'publication', ref: 'session' }, null)],
          [job, 'return', 'pending', row({ kind: 'return', ref: null }, 'ses_master')],
        ])
        const read = await t.store.pending(t.at(), 10)
        if (read.kind !== 'ok') throw new Error('pending expected')
        const delivery = (item: string, carrier: object, target: string | null) => ({
          delivery: {
            owner: t.owner,
            author: null,
            jobId: job,
            scheduleId: null,
            label: null,
            asked: '整理回信',
            item,
            carrier,
            target,
            operationKey: `${job}:${item}`,
            outcome: 'succeeded',
            reason: null,
            executionRef: 'ses_child',
            result,
            content: { kind: 'job', jobId: job, executionRef: 'ses_child' },
            at: t1,
          },
          facts: { state: 'pending', ref: null, refusal: null },
        })
        expect(read.value.deliveries).toEqual([
          delivery('publication', { kind: 'publication', ref: 'session' }, null),
          delivery('return', { kind: 'return', ref: null }, 'ses_master'),
          delivery('archive', { kind: 'archive', ref: 'drb' }, 'drb_1/成品库'),
        ])
        const from = { state: 'pending', ref: null, refusal: null } as const
        const base = { kind: 'delivery', owner: t.owner, jobId: job as never, at: t.at() } as const
        const handed = { state: 'handed', ref: 'p-1', refusal: null } as const
        expect(
          await t.store.commit({ ...base, item: 'publication', from: handed, next: handed }),
        ).toEqual({ kind: 'stale' })
        expect(await t.store.commit({ ...base, item: 'publication', from, next: handed })).toEqual({
          kind: 'committed',
          replayed: false,
        })
        const unknown = { state: 'unknown', ref: null, refusal: null } as const
        expect(await t.store.commit({ ...base, item: 'archive', from, next: unknown })).toEqual({
          kind: 'committed',
          replayed: false,
        })
        expect(await t.store.commit({ ...base, item: 'publication', from, next: handed })).toEqual({
          kind: 'stale',
        })
        const detail = await t.w.facet(t.dispatcher).get(context, { jobId: job as never })
        const view = (item: string, state: string, target: string | null, ref: string | null) => ({
          item,
          state,
          at: t1,
          operationKey: `${job}:${item}`,
          target,
          result,
          ref,
          refusal: null,
        })
        expect(detail.kind === 'ok' ? detail.value.deliveries : detail).toEqual([
          view('publication', 'handed', null, 'p-1'),
          view('return', 'pending', 'ses_master', null),
          view('archive', 'unknown', 'drb_1/成品库', null),
        ])
        expect(detail.kind === 'ok' ? detail.value.job.body : detail).toMatchObject({
          outcome: 'succeeded',
        })
        const again = await t.store.pending(t.at(), 10)
        expect(
          again.kind === 'ok'
            ? again.value.deliveries.map(item => [item.delivery.item, item.facts.state])
            : again,
        ).toEqual([
          ['return', 'pending'],
          ['archive', 'unknown'],
        ])
      } finally {
        await t.dispatcher.close()
        await t.w.close()
      }
    })

    it('an unknown receipt of a return is asked after, and the return is not handed twice', async () => {
      const t = await world()
      const job = randomUUID()
      try {
        await t.direct(job, 'ses_master')
        await t.step(job, { kind: 'cancel' })
        const calls: string[] = []
        let answer: { kind: 'unknown' } | { kind: 'taken'; ref: string } = { kind: 'unknown' }
        const carrier = {
          hand: async (given: { operationKey: string }) => (
            calls.push(`hand:${given.operationKey}`),
            answer
          ),
          query: async (given: { operationKey: string }) => (
            calls.push(`query:${given.operationKey}`),
            answer
          ),
        }
        const ports = {
          owner: t.owner,
          carrier: (need: { kind: string }) => (need.kind === 'return' ? carrier : undefined),
          commit: async (command: never) => (await t.store.commit(command)).kind === 'committed',
        }
        const round = async () => {
          const read = await t.store.pending(t.at(), 10)
          if (read.kind !== 'ok') throw new Error('pending expected')
          for (const item of read.value.deliveries) await handDelivery(ports as never, item, t.at())
        }
        await round()
        answer = { kind: 'taken', ref: `${job}:return` }
        await round()
        await round()
        expect(calls).toEqual([`hand:${job}:return`, `query:${job}:return`])
        expect(t.rows().map(row => row.slice(1, 3))).toEqual([
          ['archive', 'pending'],
          ['publication', 'pending'],
          ['return', 'handed'],
        ])
      } finally {
        await t.dispatcher.close()
        await t.w.close()
      }
    })

    it('each period of a series has its own result, by the series and the time it was due, and each carries the author of the schedule', async () => {
      const t = await world()
      try {
        const id = await t.w.create(
          everyMinute({ purpose: { ...everyMinute().purpose, work: work('ses_master') } as never }),
          'series',
        )
        await t.dispatcher.round()
        t.w.time.advance(MINUTE)
        await t.dispatcher.round()
        t.w.time.advance(MINUTE)
        await t.dispatcher.round()
        const jobs = t.w.jobs(id).map(row => [String(row['job_id']), String(row['slot_at'])])
        expect(jobs).toHaveLength(2)
        for (const [jobId] of jobs) await t.step(String(jobId), { kind: 'cancel' })
        const read = await t.store.pending(t.at(), 10)
        if (read.kind !== 'ok') throw new Error('pending expected')
        const returns = read.value.deliveries.filter(item => item.delivery.item === 'return')
        const stored = t.w.rows('SELECT record FROM sc_schedules')[0]?.['record']
        const author = (JSON.parse(String(stored)) as { view: { author: unknown } }).view.author
        expect(
          returns
            .map(item => [item.delivery.jobId, item.delivery.result, item.delivery.author])
            .toSorted((left, right) => (String(left[0]) < String(right[0]) ? -1 : 1)),
        ).toEqual(
          jobs
            .map(([jobId, slotAt]) => [
              jobId,
              { ref: `${SERIES}:${String(slotAt)}`, seriesId: SERIES, scheduledAt: slotAt },
              author,
            ])
            .toSorted((left, right) => (String(left[0]) < String(right[0]) ? -1 : 1)),
        )
        expect(new Set(returns.map(item => item.delivery.result.ref)).size).toBe(2)
      } finally {
        await t.dispatcher.close()
        await t.w.close()
      }
    })

    it('a publication that took writes the event its attention asks for in the same commit; one that has not taken, or a silent one, writes none', async () => {
      const t = await world()
      const jobs = { notify: randomUUID(), inbox: randomUUID(), silent: randomUUID() }
      const results = () =>
        t.w
          .rows(
            "SELECT job_id, event, state, notice FROM sc_job_notices WHERE event LIKE 'result.%' ORDER BY event",
          )
          .map(row => [
            row['job_id'],
            row['event'],
            row['state'],
            JSON.parse(String(row['notice'])),
          ])
      try {
        for (const [attention, job] of Object.entries(jobs)) {
          await t.direct(job, null, attention)
          await t.step(job, { kind: 'startIntent' })
          await t.step(job, { kind: 'taken', executionRef: 'ses_child', running: true })
          await t.step(job, { kind: 'ended', report: 'succeeded', result: true, reason: '' })
        }
        const publish = (job: string, from: object, next: object, at: string) =>
          t.store.commit({
            kind: 'delivery',
            owner: t.owner,
            jobId: job as never,
            item: 'publication',
            from,
            next,
            at,
          } as never)
        const pending = { state: 'pending', ref: null, refusal: null }
        const unknown = { state: 'unknown', ref: null, refusal: null }
        const archived = { state: 'handed', ref: 'a-1', refusal: null }
        const archive = { kind: 'delivery', owner: t.owner, jobId: jobs.notify, at: t.at() }
        await t.store.commit({
          ...archive,
          item: 'archive',
          from: pending,
          next: archived,
        } as never)
        await publish(jobs.notify, pending, unknown, t.at())
        expect(results()).toEqual([])
        const at = t.at()
        for (const [job, from] of [
          [jobs.notify, unknown],
          [jobs.inbox, pending],
          [jobs.silent, pending],
        ] as const)
          await publish(
            job,
            from,
            { state: 'handed', ref: `${job}:publication`, refusal: null },
            at,
          )
        const row = { at, reason: null, ref: null, refusal: null }
        expect(results()).toEqual([
          [jobs.inbox, 'result.inbox', 'pending', row],
          [jobs.notify, 'result.notify', 'pending', row],
        ])
      } finally {
        await t.dispatcher.close()
        await t.w.close()
      }
    })

    it('a Job cancelled before it starts still owes its return; work that returns nowhere owes none', async () => {
      const t = await world()
      const [first, second] = [randomUUID(), randomUUID()]
      try {
        await t.direct(first, 'ses_master')
        await t.step(first, { kind: 'cancel' })
        await t.direct(second, null)
        await t.step(second, { kind: 'cancel' })
        expect(t.rows().map(row => row.slice(0, 3))).toEqual(
          [
            [first, 'archive', 'pending'],
            [first, 'publication', 'pending'],
            [first, 'return', 'pending'],
            [second, 'archive', 'pending'],
            [second, 'publication', 'pending'],
          ].toSorted((left, right) => (String(left[0]) < String(right[0]) ? -1 : 1)),
        )
      } finally {
        await t.dispatcher.close()
        await t.w.close()
      }
    })
  },
)
