// @module-tag slow
import { describe, expect, it } from 'vitest'
import {
  createScheduleLocalApplication,
  type ScheduleLocalApplication,
} from '@omne-harness/schedule-local'
import { localOptions } from '../assembly/fixture.ts'
import { context } from '../storage/data.ts'
import { dispatchWorld, everyMinute, type DispatchWorldOptions } from './world.ts'

type World = Awaited<ReturnType<typeof dispatchWorld>>
const work = { kind: 'program', programRef: 'probe', input: {} } as const
const options: DispatchWorldOptions = {
  programs: { probe: { name: 'probe', run: async () => ({ result: true }) } },
}
const NO_FILTER = {
  agentRef: null,
  control: null,
  standing: null,
  createdBy: null,
  targetDeviceRef: null,
  calendarId: null,
  purpose: null,
} as const

/** The application over the same real storage, where `before` runs ahead of each read of the kind named. */
async function interrupted(w: World, kind: string, before: () => Promise<unknown>) {
  const local = localOptions(w.world)
  const reads: string[] = []
  const { storage } = local.sql
  const app = await createScheduleLocalApplication({
    ...local,
    sql: {
      ...local.sql,
      storage: new Proxy(storage, {
        get: (target, key) =>
          key === 'read'
            ? async (request: Parameters<typeof storage.read>[0]) => {
                const asked = (request.input as unknown as { kind: string }).kind
                reads.push(asked)
                if (asked === kind) await before()
                return storage.read(request)
              }
            : Reflect.get(target, key, target),
      }),
    },
  })
  return { app, reads }
}

type Case = Readonly<{
  ask: (app: ScheduleLocalApplication, id: string) => Promise<{ kind: string }>
  /** The read a commit lands ahead of, the reads of one reading, and what is written. */
  ahead: string
  reads: readonly string[]
  write: 'a Job' | 'a schedule'
}>
const CASES: Readonly<Record<string, Case>> = {
  'the history of a schedule': {
    ask: (app, id) =>
      app.queries.executions(context, {
        scheduleId: id as never,
        from: null,
        to: null,
        cursor: null,
        limit: 20,
      }),
    ahead: 'history',
    reads: ['get', 'historyRevision', 'history', 'historyRevision'],
    write: 'a Job',
  },
  'its revisions': {
    ask: (app, id) =>
      app.queries.revisions(context, { scheduleId: id as never, cursor: null, limit: 20 }),
    ahead: 'revisions',
    reads: ['get', 'revisions'],
    write: 'a schedule',
  },
  'the agenda': {
    ask: app =>
      app.queries.agenda(context, {
        from: '2026-11-04T00:00:00',
        to: '2026-11-04T00:05:00',
        timezone: 'UTC',
        filter: NO_FILTER,
        cursor: null,
        limit: 50,
      } as never),
    ahead: 'history',
    reads: ['list', 'historyRevision', 'get', 'history', 'list', 'historyRevision'],
    write: 'a Job',
  },
}

describe('a commit that lands while a query is read', { tags: ['slow'], timeout: 300_000 }, () => {
  it.each(Object.entries(CASES))(
    '%s: nothing landing is read once; one landing is read twice and answered',
    async (_name, { ask, ahead, reads, write }) => {
      const w = await dispatchWorld(options)
      const dispatcher = w.dispatcher()
      try {
        const id = await w.create(everyMinute(), 'read-again')
        let landing = 0
        let landed = 0
        const { app, reads: seen } = await interrupted(w, ahead, async () => {
          if (landing === 0) return
          landing -= 1
          landed += 1
          const key = `landing-${String(landed)}`
          if (write === 'a Job') await dispatcher.startDirect(work, key)
          else await w.create(everyMinute(), key)
        })
        try {
          expect(await ask(app, id)).toMatchObject({ kind: 'ok' })
          expect(seen).toEqual(reads)
          seen.length = 0
          landing = 1
          expect(await ask(app, id)).toMatchObject({ kind: 'ok' })
          expect(landed).toBe(1)
          expect(seen.slice(-reads.length)).toEqual(reads)
          expect(seen.length).toBeLessThanOrEqual(2 * reads.length)
          expect(seen.length).toBeGreaterThan(reads.length)
        } finally {
          await app.close()
        }
      } finally {
        await dispatcher.close()
        await w.close()
      }
    },
  )
})
