// @module-tag slow
import { describe, expect, it } from 'vitest'
import { staggerOffsetMs } from '@omne-harness/schedule'
import {
  ScheduleFeatureInfoSchema,
  type ScheduleFeature,
  type ScheduleInstant,
} from '@omne-harness/schedule-contract'
import type { ScheduleProgram } from '@omne-harness/schedule-local'
import { context } from '../storage/data.ts'
import { dispatchWorld, everyMinute, MINUTE, START } from './world.ts'

const iso = (ms: number) => new Date(ms).toISOString() as ScheduleInstant
const WINDOW = 30_000
const { label: _label, ...minutely } = everyMinute()
const feature: ScheduleFeature = {
  ...ScheduleFeatureInfoSchema.parse({
    name: 'probe.minute',
    version: 1,
    title: 'Every minute',
    description: 'Runs the probe every minute',
    controllable: true,
    parameters: {},
    staggerWindowMs: WINDOW,
    policyVersion: 'p1',
  }),
  template: () => minutely,
}
const features = {
  lookup: (name: string) => (name === feature.name ? feature : ('absent' as const)),
  list: () => [feature],
}
const untilStopped: ScheduleProgram = {
  name: 'probe',
  run: (_input, { signal }) =>
    new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason)),
    ),
}

describe(
  'a subscribed schedule is due at its scheduled time plus its offset',
  { tags: ['slow'], timeout: 120_000 },
  () => {
    it('is not accepted before its due time, once at it, and the same after a restart; the Job keeps both times', async () => {
      const w = await dispatchWorld({ programs: { probe: untilStopped }, features })
      try {
        const made = await w.app.commands.subscribe(context, {
          feature: 'probe.minute',
          parameters: {},
          meta: { operationKey: 'subscribe-1', expectedRevision: null },
        })
        if (made.kind !== 'committed') throw new Error(JSON.stringify(made))
        const id = made.value.scheduleId
        const offset = staggerOffsetMs({
          feature: 'probe.minute',
          scheduleId: id,
          policyVersion: 'p1',
          windowMs: WINDOW,
        })
        console.info(`stagger: schedule ${id}, offset ${offset} ms`)
        const due = (minutes: number) => iso(START + minutes * MINUTE + offset)
        const first = w.dispatcher()
        w.time.advance(MINUTE - 10_000 + offset - 1)
        await first.round()
        const beforeDue = w.jobs(id).length
        w.time.advance(1)
        await first.round()
        await first.round()
        const atDue = w.jobs(id).map(job => job['slot_at'])
        await first.close()
        const restarted = w.dispatcher('after-restart')
        await restarted.round()
        w.time.advance(MINUTE - 1)
        await restarted.round()
        const beforeSecond = w.jobs(id).length
        w.time.advance(1)
        await restarted.round()
        const jobs = w.jobs(id)
        const read = await w.facet(restarted).get(context, { jobId: jobs[0]?.['job_id'] as never })
        const slot = read.kind === 'ok' ? read.value.slot : null
        expect({
          subscription: made.value.subscription,
          next: [made.value.nextOccurrence?.scheduledAt, made.value.nextOccurrence?.dueAt],
          beforeDue,
          atDue,
          beforeSecond,
          slots: jobs.map(job => job['slot_at']),
          kept: (w.view(id)['subscription'] as { staggerOffsetMs: number }).staggerOffsetMs,
          job: [slot?.scheduledAt, slot?.dueAt],
        }).toEqual({
          subscription: {
            feature: 'probe.minute',
            featureVersion: 1,
            parameters: {},
            staggerOffsetMs: offset,
            policyVersion: 'p1',
          },
          next: [iso(START + MINUTE), offset === 0 ? null : due(1)],
          beforeDue: 0,
          atDue: [iso(START + MINUTE)],
          beforeSecond: 1,
          slots: [iso(START + MINUTE), iso(START + 2 * MINUTE)],
          kept: offset,
          job: [iso(START + MINUTE), offset === 0 ? null : due(1)],
        })
        await restarted.close()
      } finally {
        await w.close()
      }
    })
  },
)

describe(
  'a subscribed schedule is missed by its due time',
  { tags: ['slow'], timeout: 120_000 },
  () => {
    it('the host was off across three original times; the last came back before its due time and is accepted when due, the two before are missed', async () => {
      const w = await dispatchWorld({ programs: { probe: untilStopped }, features, gapMs: MINUTE })
      try {
        const made = await w.app.commands.subscribe(context, {
          feature: 'probe.minute',
          parameters: {},
          meta: { operationKey: 'subscribe-off', expectedRevision: null },
        })
        if (made.kind !== 'committed') throw new Error(JSON.stringify(made))
        const id = made.value.scheduleId
        const offset = made.value.subscription?.staggerOffsetMs ?? 0
        console.info(`stagger: schedule ${id}, offset ${offset} ms`)
        expect(
          offset,
          'an offset leaves room between the original and the due time',
        ).toBeGreaterThan(1)
        const before = w.dispatcher()
        await before.round()
        await before.close()
        w.time.setWall(START + 3 * MINUTE + Math.floor(offset / 2))
        const after = w.dispatcher('after-off')
        await after.round()
        const beforeDue = w.jobs(id).length
        w.time.setWall(START + 3 * MINUTE + offset)
        await after.round()
        const lapses = w
          .rows(`SELECT from_at, lapse FROM sc_lapses WHERE schedule_id = '${id}'`)
          .map(row => {
            const lapse = JSON.parse(String(row['lapse'])) as { count: number; reason: string }
            return [row['from_at'], lapse.count, lapse.reason]
          })
        expect({ lapses, beforeDue, slots: w.jobs(id).map(job => job['slot_at']) }).toEqual({
          lapses: [[iso(START + MINUTE), 2, 'catch-up-none']],
          beforeDue: 0,
          slots: [iso(START + 3 * MINUTE)],
        })
        await after.close()
      } finally {
        await w.close()
      }
    })
  },
)
