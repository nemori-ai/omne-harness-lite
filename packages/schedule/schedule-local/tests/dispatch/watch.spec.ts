// @module-tag slow
import { describe, expect, it } from 'vitest'
import { context } from '../storage/data.ts'
import type { ScheduleProgram } from '@omne-harness/schedule-local'
import { dispatchWorld, everyMinute, MINUTE, START } from './world.ts'

const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const iso = (ms: number) => new Date(ms).toISOString()

function hourly(catchUp: { kind: 'none' } | { kind: 'latest'; maximum: number }) {
  const base = everyMinute()
  if (base.purpose.kind !== 'execution') throw new Error('execution expected')
  return {
    ...base,
    recurrence: { ...base.recurrence, expression: '0 * * * *' },
    purpose: { ...base.purpose, catchUp },
  } as typeof base
}

const untilStopped: ScheduleProgram = {
  name: 'probe',
  run: (_input, { signal }) =>
    new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason)),
    ),
}

type World = Awaited<ReturnType<typeof dispatchWorld>>
async function control(w: World, id: string, action: 'pause' | 'resume', revision: number) {
  await w.stamp()
  const done = await w.app.commands.execute(context, {
    action,
    scheduleId: id,
    reason: null,
    meta: { operationKey: `${action}-${revision}`, expectedRevision: w.view(id)['revision'] },
  } as never)
  expect(done.kind).toBe('committed')
}

describe(
  'watching and catching up: a missed stretch is disposed in one commit',
  { tags: ['slow'], timeout: 300_000 },
  () => {
    it('scenario 4: the host was off from before 08:00 to 10:30; with latest 1 only 10:00 is done, 08:00 and 09:00 are written as missed', async () => {
      const w = await dispatchWorld({ gapMs: 2 * HOUR })
      try {
        const id = await w.create(hourly({ kind: 'latest', maximum: 1 }), 'scenario-4')
        const before = w.dispatcher()
        for (let hour = 0; hour < 8; hour += 1) {
          await before.round()
          w.time.advance(HOUR)
        }
        await before.close()
        w.time.setWall(START + 10 * HOUR + 30 * MINUTE)
        const dispatcher = w.dispatcher()
        await dispatcher.round()
        const accepted = w.receipts(id).map(item => item.at)
        expect(accepted.slice(-2)).toEqual([iso(START + 7 * HOUR), iso(START + 10 * HOUR)])
        const origins = w
          .rows(`SELECT slot_at, job FROM sc_jobs WHERE schedule_id = '${id}' ORDER BY slot_at`)
          .map(row => [row['slot_at'], JSON.parse(String(row['job'])).run.origin])
        expect(origins.slice(-2)).toEqual([
          [iso(START + 7 * HOUR), 'due'],
          [iso(START + 10 * HOUR), 'catchUp'],
        ])
        const lapses = w.rows(
          `SELECT from_at, through_at, lapse FROM sc_lapses WHERE schedule_id = '${id}'`,
        )
        expect(lapses).toHaveLength(1)
        expect(lapses[0]?.['from_at']).toBe(iso(START + 8 * HOUR))
        expect(JSON.parse(String(lapses[0]?.['lapse']))).toMatchObject({
          cause: 'stopped',
          reason: 'catch-up-latest',
          count: 2,
          selected: 1,
        })
        w.time.advance(30 * MINUTE)
        await dispatcher.round()
        expect(
          w
            .receipts(id)
            .map(item => item.at)
            .at(-1),
        ).toBe(iso(START + 11 * HOUR))
        expect(w.view(id)).toMatchObject({ eligibleConsumed: 11, acceptedJobCount: 9 })
        await dispatcher.close()
      } finally {
        await w.close()
      }
    })

    it('a month off with latest 2: two are done, the rest is one lapse, and another round adds nothing', async () => {
      const w = await dispatchWorld({ gapMs: 2 * HOUR })
      try {
        const id = await w.create(hourly({ kind: 'latest', maximum: 2 }), 'month')
        const before = w.dispatcher()
        await before.round()
        await before.close()
        w.time.setWall(START + 30 * DAY + 10 * MINUTE)
        const dispatcher = w.dispatcher()
        await dispatcher.round()
        await dispatcher.round()
        expect(w.receipts(id).map(item => item.at)).toEqual([
          iso(START + 30 * DAY - HOUR),
          iso(START + 30 * DAY),
        ])
        const [lapse] = w.rows(`SELECT lapse FROM sc_lapses WHERE schedule_id = '${id}'`)
        expect(JSON.parse(String(lapse?.['lapse']))).toMatchObject({
          count: 30 * 24 - 2,
          selected: 2,
        })
        expect(
          w.rows(`SELECT count(*) AS n FROM sc_lapses WHERE schedule_id = '${id}'`)[0]?.['n'],
        ).toBe(1)
        expect(w.view(id)).toMatchObject({ eligibleConsumed: 30 * 24, acceptedJobCount: 2 })
        await dispatcher.close()
      } finally {
        await w.close()
      }
    })

    it('paused across two slots, then resumed: those two are missed by the catch-up policy, the next is on time', async () => {
      const w = await dispatchWorld({ gapMs: 2 * HOUR })
      try {
        const id = await w.create(hourly({ kind: 'none' }), 'paused')
        const dispatcher = w.dispatcher()
        await dispatcher.round()
        const control = async (action: 'pause' | 'resume', revision: number) => {
          await w.stamp()
          return w.app.commands.execute(context, {
            action,
            scheduleId: id,
            reason: null,
            meta: { operationKey: `${action}-${revision}`, expectedRevision: revision },
          } as never)
        }
        expect((await control('pause', 1)).kind).toBe('committed')
        for (const _ of [1, 2]) {
          w.time.advance(HOUR)
          await dispatcher.round()
        }
        w.time.advance(10 * MINUTE)
        expect((await control('resume', 2)).kind).toBe('committed')
        w.time.advance(MINUTE)
        await dispatcher.round()
        await dispatcher.round()
        expect(w.receipts(id)).toEqual([])
        expect(w.view(id)).toMatchObject({ eligibleConsumed: 2 })
        const [lapse] = w.rows(`SELECT lapse FROM sc_lapses WHERE schedule_id = '${id}'`)
        expect(JSON.parse(String(lapse?.['lapse']))).toMatchObject({
          cause: 'paused',
          reason: 'catch-up-none',
          count: 2,
        })
        w.time.advance(HOUR)
        await dispatcher.round()
        expect(w.receipts(id).map(item => item.at)).toEqual([iso(START + 3 * HOUR)])
        await dispatcher.close()
      } finally {
        await w.close()
      }
    })

    it.each([{ kind: 'none' } as const, { kind: 'latest', maximum: 1 } as const])(
      'paused across two slots, then resumed with catch-up %o: the next time shown is never a past moment',
      async catchUp => {
        const w = await dispatchWorld({ gapMs: 2 * HOUR })
        try {
          const id = await w.create(hourly(catchUp), 'shown-next')
          const shown: (string | null)[] = []
          const look = () => {
            const next = w.view(id)['nextOccurrence'] as { scheduledAt: string } | null
            shown.push(next?.scheduledAt ?? null)
            if (next !== null) expect(next.scheduledAt > iso(w.time.source.now())).toBe(true)
            return next?.scheduledAt ?? null
          }
          const dispatcher = w.dispatcher(undefined, undefined, store => ({
            ...store,
            async commit(command) {
              const result = await store.commit(command)
              look()
              return result
            },
          }))
          await dispatcher.round()
          expect(look()).toBe(iso(START + HOUR))
          await control(w, id, 'pause', 1)
          expect(look()).toBeNull()
          for (const _ of [1, 2]) {
            w.time.advance(HOUR)
            await dispatcher.round()
            expect(look()).toBeNull()
          }
          w.time.advance(10 * MINUTE)
          await control(w, id, 'resume', 2)
          look()
          w.time.advance(MINUTE)
          await dispatcher.round()
          expect(look()).toBe(iso(START + 3 * HOUR))
          await dispatcher.round()
          expect(look()).toBe(iso(START + 3 * HOUR))
          expect(w.receipts(id).map(item => item.at)).toEqual(
            catchUp.kind === 'none' ? [] : [iso(START + 2 * HOUR)],
          )
          expect(shown.filter(value => value !== null).length).toBeGreaterThan(2)
          await dispatcher.close()
        } finally {
          await w.close()
        }
      },
    )

    it('the ordinal of each slot goes on from the count: accepted on time, counted as missed, and caught up from the queue', async () => {
      const w = await dispatchWorld({ gapMs: 2 * HOUR })
      try {
        const limited = {
          ...hourly({ kind: 'latest', maximum: 2 }),
          limits: { eligibleLimit: 20, jobLimit: null, excludeDates: [] },
        }
        const id = await w.create(limited, 'ordinals')
        const state = () =>
          JSON.parse(
            String(
              w.rows(`SELECT state FROM sc_dispatch WHERE schedule_id = '${id}'`)[0]?.['state'],
            ),
          ) as { next: { eligibleOrdinal: number } | null }
        const before = w.dispatcher()
        await before.round()
        expect(state().next?.eligibleOrdinal).toBe(1)
        for (const ordinal of [2, 3]) {
          w.time.advance(HOUR)
          await before.round()
          expect(state().next?.eligibleOrdinal).toBe(ordinal)
        }
        await before.close()
        w.time.setWall(START + 7 * HOUR + 30 * MINUTE)
        const dispatcher = w.dispatcher()
        await dispatcher.round()
        const accepted = () =>
          w
            .rows(`SELECT receipt FROM sc_receipts WHERE schedule_id = '${id}' ORDER BY slot_at`)
            .map(
              row =>
                (JSON.parse(String(row['receipt'])) as { candidate: { eligibleOrdinal: number } })
                  .candidate.eligibleOrdinal,
            )
        expect(accepted()).toEqual([1, 2, 6, 7])
        expect(w.view(id)).toMatchObject({ eligibleConsumed: 7 })
        expect(state().next?.eligibleOrdinal).toBe(8)
        await dispatcher.close()
        await control(w, id, 'pause', 1)
        w.time.advance(3 * HOUR)
        await control(w, id, 'resume', 2)
        const resumed = w.dispatcher()
        await resumed.round()
        expect(accepted()).toEqual([1, 2, 6, 7, 9, 10])
        expect(w.view(id)).toMatchObject({ eligibleConsumed: 10 })
        expect(state().next?.eligibleOrdinal).toBe(11)
        await resumed.close()
      } finally {
        await w.close()
      }
    })

    it('a schedule that is only watched is looked at every half of the longest gap, not every round interval; its slot is still taken at its own time, in the same watch', async () => {
      const w = await dispatchWorld({ gapMs: 20 * MINUTE })
      try {
        const id = await w.create(hourly({ kind: 'none' }), 'watch-beat')
        let beats = 0
        const dispatcher = w.dispatcher(undefined, undefined, store => ({
          ...store,
          commit: command => {
            if (command.kind === 'beat') beats += 1
            return store.commit(command)
          },
        }))
        const until = async (holds: () => boolean) => {
          for (let tries = 0; tries < 500 && !holds(); tries += 1)
            await new Promise(resolve => setTimeout(resolve, 10))
          return holds()
        }
        const quiet = () => new Promise(resolve => setTimeout(resolve, 150))
        dispatcher.start()
        expect(await until(() => beats === 1 && w.time.pending() === 3)).toBe(true)
        const watch = w.rows('SELECT watch_from FROM sc_watch')
        for (let round = 1; round <= 5; round += 1) {
          w.time.advance(10 * MINUTE - 1)
          await quiet()
          expect(beats).toBe(round)
          w.time.advance(1)
          expect(await until(() => beats === round + 1 && w.time.pending() === 3)).toBe(true)
        }
        expect(w.receipts(id)).toEqual([])
        w.time.advance(10 * MINUTE)
        expect(await until(() => w.receipts(id).length === 1)).toBe(true)
        expect(w.receipts(id)[0]?.['at']).toBe(iso(START + HOUR))
        expect(
          w
            .rows(`SELECT job FROM sc_jobs WHERE schedule_id = '${id}'`)
            .map(row => JSON.parse(String(row['job'])).run.origin),
        ).toEqual(['due'])
        expect(w.rows('SELECT watch_from FROM sc_watch')).toEqual(watch)
        await dispatcher.close()
      } finally {
        await w.close()
      }
    })

    it('a wall clock moved forward under a schedule that is only watched brings the heartbeat at once: the slot due half a minute later is taken, in the watch that starts at the move', async () => {
      const w = await dispatchWorld({ gapMs: 20 * MINUTE })
      try {
        const id = await w.create(hourly({ kind: 'none' }), 'watch-moved')
        let beats = 0
        const dispatcher = w.dispatcher(undefined, undefined, store => ({
          ...store,
          commit: command => {
            if (command.kind === 'beat') beats += 1
            return store.commit(command)
          },
        }))
        const until = async (holds: () => boolean) => {
          for (let tries = 0; tries < 500 && !holds(); tries += 1)
            await new Promise(resolve => setTimeout(resolve, 10))
          return holds()
        }
        dispatcher.start()
        expect(await until(() => beats === 1 && w.time.pending() === 3)).toBe(true)
        const woke = START + HOUR - 30_000
        w.time.setWall(woke)
        expect(await until(() => beats === 2 && w.time.pending() === 3)).toBe(true)
        expect(w.rows('SELECT watch_from FROM sc_watch')).toEqual([{ watch_from: iso(woke) }])
        w.time.advance(30_001)
        expect(await until(() => w.receipts(id).length === 1)).toBe(true)
        expect(w.receipts(id)[0]?.['at']).toBe(iso(START + HOUR))
        expect(
          w
            .rows(`SELECT job FROM sc_jobs WHERE schedule_id = '${id}'`)
            .map(row => JSON.parse(String(row['job'])).run.origin),
        ).toEqual(['due'])
        await dispatcher.close()
      } finally {
        await w.close()
      }
    })

    it('the application wakes its dispatcher after a committed command: a resume shows the next time without waiting a round', async () => {
      const w = await dispatchWorld({ gapMs: 2 * HOUR, watching: true })
      try {
        const id = await w.create(hourly({ kind: 'none' }), 'woken')
        const shown = async () => {
          for (let tries = 0; tries < 200; tries += 1) {
            const state = w.rows(`SELECT revision FROM sc_dispatch WHERE schedule_id = '${id}'`)[0]
            if (state?.['revision'] === w.view(id)['revision']) break
            await new Promise(resolve => setTimeout(resolve, 10))
          }
          return (
            (w.view(id)['nextOccurrence'] as { scheduledAt: string } | null)?.scheduledAt ?? null
          )
        }
        expect(await shown()).toBe(iso(START + HOUR))
        await control(w, id, 'pause', 1)
        expect(await shown()).toBeNull()
        await control(w, id, 'resume', 2)
        expect(await shown()).toBe(iso(START + HOUR))
      } finally {
        await w.close()
      }
    })

    it('a Job another process started is taken up by a look, and the rounds come back; a look with nothing new commits nothing and arms no timer', async () => {
      const w = await dispatchWorld({
        gapMs: 2 * HOUR,
        watching: true,
        programs: { probe: untilStopped },
      })
      try {
        const timers = async (wanted: (count: number) => boolean) => {
          for (let tries = 0; tries < 300 && !wanted(w.time.pending()); tries += 1)
            await new Promise(resolve => setTimeout(resolve, 10))
          return w.time.pending()
        }
        await w.app.round?.()
        expect(await timers(count => count === 0)).toBe(0)
        const before = w.rows('SELECT * FROM sc_watch')
        await w.app.look?.()
        expect(w.rows('SELECT * FROM sc_watch')).toEqual(before)
        expect(await timers(count => count === 0)).toBe(0)
        const elsewhere = w.dispatcher(
          '00000000-0000-8000-8000-000000000009',
          undefined,
          undefined,
          async () => false,
        )
        const work = { kind: 'program', programRef: 'probe', input: {} } as const
        const started = await elsewhere.startDirect(work, 'from-elsewhere')
        await elsewhere.close()
        expect(await timers(count => count === 0)).toBe(0)
        const state = () =>
          w.rows(`SELECT state FROM sc_jobs WHERE job_id = '${started.jobId}'`)[0]?.['state']
        expect(state()).toBe('accepted')
        await w.app.look?.()
        expect(await timers(count => count > 0)).toBeGreaterThan(0)
        expect(state()).toBe('running')
      } finally {
        await w.close()
      }
    })

    it('with no active schedule the dispatcher of the application holds no timer; a schedule brings its rounds back, and pausing the only one sends it to rest again', async () => {
      const w = await dispatchWorld({ gapMs: 2 * HOUR, watching: true })
      try {
        const timers = async (wanted: (count: number) => boolean) => {
          for (let tries = 0; tries < 300 && !wanted(w.time.pending()); tries += 1)
            await new Promise(resolve => setTimeout(resolve, 10))
          return w.time.pending()
        }
        await w.app.round?.()
        expect(await timers(count => count === 0)).toBe(0)
        const id = await w.create(hourly({ kind: 'none' }), 'rests')
        expect(await timers(count => count > 0)).toBeGreaterThan(0)
        await control(w, id, 'pause', 1)
        expect(await timers(count => count === 0)).toBe(0)
        await control(w, id, 'resume', 2)
        expect(await timers(count => count > 0)).toBeGreaterThan(0)
      } finally {
        await w.close()
      }
    })

    it('resumed before any slot passed: the next time is shown again without waiting for that slot', async () => {
      const w = await dispatchWorld({ gapMs: 2 * HOUR })
      try {
        const id = await w.create(hourly({ kind: 'none' }), 'short-pause')
        const dispatcher = w.dispatcher()
        await dispatcher.round()
        const control = async (action: 'pause' | 'resume', revision: number) => {
          await w.stamp()
          return w.app.commands.execute(context, {
            action,
            scheduleId: id,
            reason: null,
            meta: { operationKey: `${action}-${revision}`, expectedRevision: revision },
          } as never)
        }
        expect((await control('pause', 1)).kind).toBe('committed')
        w.time.advance(10 * MINUTE)
        expect((await control('resume', 2)).kind).toBe('committed')
        await dispatcher.round()
        expect(w.view(id)['nextOccurrence']).toMatchObject({ scheduledAt: iso(START + HOUR) })
        expect(w.view(id)).toMatchObject({ eligibleConsumed: 0, revision: 3 })
        await dispatcher.close()
      } finally {
        await w.close()
      }
    })

    it('a per-minute schedule off for a year goes over the counting budget: one lapse, not counted one by one, none caught up, done within the round', async () => {
      const w = await dispatchWorld({ gapMs: 2 * HOUR })
      try {
        const id = await w.create(everyMinute(), 'year')
        const before = w.dispatcher()
        await before.round()
        await before.close()
        w.time.setWall(START + 365 * DAY + 10_000)
        const dispatcher = w.dispatcher()
        const started = performance.now()
        await dispatcher.round()
        const took = performance.now() - started
        expect(w.receipts(id)).toEqual([])
        const lapses = w.rows(`SELECT lapse FROM sc_lapses WHERE schedule_id = '${id}'`)
        expect(lapses).toHaveLength(1)
        expect(JSON.parse(String(lapses[0]?.['lapse']))).toMatchObject({
          reason: 'over-budget',
          count: null,
          selected: 0,
        })
        expect(took).toBeLessThan(60_000)
        w.time.advance(MINUTE)
        await dispatcher.round()
        expect(w.receipts(id).map(item => item.at)).toEqual([iso(START + 365 * DAY + MINUTE)])
        await dispatcher.close()
      } finally {
        await w.close()
      }
    })

    it('with an eligible limit, an over-budget stretch is counted over several commits: none caught up, the count reaches the limit, the schedule is exhausted', async () => {
      const w = await dispatchWorld({ gapMs: 2 * HOUR })
      try {
        const id = await w.create(
          everyMinute({ limits: { eligibleLimit: 1500, jobLimit: null, excludeDates: [] } }),
          'counted',
        )
        const before = w.dispatcher()
        await before.round()
        await before.close()
        w.time.setWall(START + 365 * DAY + 10_000)
        const dispatcher = w.dispatcher()
        await dispatcher.round()
        expect(w.receipts(id)).toEqual([])
        const lapses = w
          .rows(`SELECT lapse FROM sc_lapses WHERE schedule_id = '${id}' ORDER BY from_at`)
          .map(row => JSON.parse(String(row['lapse'])))
        expect(lapses.map(lapse => [lapse.count, lapse.more])).toEqual([
          [1000, true],
          [500, false],
        ])
        expect(w.view(id)).toMatchObject({ eligibleConsumed: 1500, control: 'exhausted' })
        await dispatcher.close()
      } finally {
        await w.close()
      }
    })
  },
)
