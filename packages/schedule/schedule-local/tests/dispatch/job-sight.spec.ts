// @module-tag slow
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ReadAccess, ReadResult } from '@omne-harness/schedule'
import {
  ScheduleErrorCodeSchema,
  type ScheduleDomainError,
  type ScheduleJobs,
} from '@omne-harness/schedule-contract'
import { localOptions } from '../assembly/fixture.ts'
import { context } from '../storage/data.ts'
import { dispatchWorld, everyMinute, MINUTE } from './world.ts'

type World = Awaited<ReturnType<typeof dispatchWorld>>
type Code = ScheduleDomainError['code']
const work = { kind: 'program', programRef: 'probe', input: {} } as const
const NOWHERE = '00000000-0000-4000-8000-000000000000' as never
/** The only answers that say a caller sees nothing there; any other failure does not tell. */
const UNSEEN: readonly Code[] = ['unauthenticated', 'not_found', 'forbidden']
const errorOf = (code: Code): ScheduleDomainError => ({
  code,
  message: `why: ${code}`,
  retryable: true,
  requestId: context.requestId,
  details: {},
})
const refusing = (code: Code) => async () => ({ kind: 'error' as const, error: errorOf(code) })

describe('whether a caller sees a Job', { tags: ['slow'], timeout: 300_000 }, () => {
  let w: World
  let dispatcher: ReturnType<World['dispatcher']>
  /** A Job of a schedule, one of another schedule, and one of none, all carried out by sessions this test names. */
  let slot: never
  let direct: never
  beforeAll(async () => {
    w = await dispatchWorld({
      programs: { probe: { name: 'probe', run: () => new Promise(() => undefined) } },
    })
    dispatcher = w.dispatcher()
    const id = await w.create(everyMinute(), 'sight')
    await dispatcher.round()
    w.time.advance(MINUTE)
    await dispatcher.round()
    slot = String(w.jobs(id)[0]?.['job_id']) as never
    const started = await dispatcher.startDirect(work, 'sight-direct')
    direct = started.jobId as never
  })
  afterAll(async () => {
    await dispatcher.close()
    await w.close()
  })

  /** The reads of one Job, for one asked about: show, cancel, and the recall of a cancel. */
  const asking = (jobs: ScheduleJobs, jobId: never) => [
    jobs.get(context, { jobId }),
    jobs.cancel(context, { jobId, operationKey: 'sight-cancel' }),
    jobs.queryCancel(context, { jobId, operationKey: 'sight-cancel' }),
  ]
  const cancels = () => w.rows("SELECT event FROM sc_job_events WHERE event LIKE '%cancel%'")
  const jobsNow = () => w.rows('SELECT job_id FROM sc_jobs').length

  it.each(ScheduleErrorCodeSchema.options)(
    'its schedule answers %s: unseen word for word as a missing one, or the failure itself',
    async code => {
      const jobs = w.facet(dispatcher, { queries: { get: refusing(code) } })
      const missing = await Promise.all(asking(jobs, NOWHERE))
      const told = { kind: 'error', error: errorOf(code) }
      expect(await Promise.all(asking(jobs, slot))).toEqual(
        UNSEEN.includes(code) ? missing : [told, told, told],
      )
      expect(missing).toMatchObject([1, 2, 3].map(() => ({ error: { code: 'not_found' } })))
      expect(cancels()).toEqual([])
    },
  )

  const access = (kind: 'absent' | 'changed'): ReadResult<ReadAccess> => ({ kind })
  const unavailable = (code: Code): ReadResult<ReadAccess> => ({
    kind: 'unavailable',
    error: errorOf(code),
  })
  const other = async (): Promise<ReadResult<ReadAccess>> => {
    const own = await localOptions(w.world).query.authorizer.observe({
      context,
      action: 'executions',
    })
    if (own.kind !== 'ok') throw new Error('Expected access')
    return {
      kind: 'ok',
      value: { ...own.value, owner: { kind: 'tenant', tenantId: 't1', ownerId: 'bob' } as never },
    }
  }
  it.each<[string, () => Promise<ReadResult<ReadAccess>>, Code]>([
    ['another owner', other, 'not_found'],
    ['none', async () => access('absent'), 'not_found'],
    ['a refusal', async () => unavailable('forbidden'), 'not_found'],
    ['a change', async () => access('changed'), 'authority_unavailable'],
    ['a throw', () => Promise.reject(new Error('down')), 'authority_unavailable'],
    ['a failure', async () => unavailable('provider_failure'), 'provider_failure'],
  ])(
    'the authority answers %s: a direct Job, a start and its recall are all refused alike, and nothing is started',
    async (_name, observe, code) => {
      const { query } = localOptions(w.world)
      const jobs = w.facet(dispatcher, { authorizer: { ...query.authorizer, observe } })
      const before = jobsNow()
      const answers = await Promise.all([
        ...asking(jobs, direct),
        jobs.start(context, { work, operationKey: 'sight-new' }),
        jobs.queryStart(context, { work, operationKey: 'sight-direct' }),
        jobs.queryStart(context, { work, operationKey: 'sight-never' }),
      ])
      expect(answers.map(answer => answer.kind === 'error' && answer.error.code)).toEqual(
        answers.map(() => code),
      )
      expect(jobsNow()).toBe(before)
      expect(cancels()).toEqual([])
    },
  )

  it('asks for no more than it did: the same reads of the store, and one look at who may see', async () => {
    const { query, sql } = localOptions(w.world)
    const steps: string[] = []
    const jobs = w.facet(dispatcher, {
      queries: {
        get: (ctx, input) => (steps.push('schedule'), w.app.queries.get(ctx, input)),
      },
      authorizer: {
        ...query.authorizer,
        observe: input => (steps.push('authority'), query.authorizer.observe(input)),
      },
      sql: {
        ...sql,
        storage: new Proxy(sql.storage, {
          get: (target, key) =>
            key === 'read'
              ? (request: Parameters<typeof sql.storage.read>[0]) => {
                  steps.push((request.input as unknown as { kind: string }).kind)
                  return sql.storage.read(request)
                }
              : Reflect.get(target, key, target),
        }),
      },
    })
    const taken = async (ask: () => Promise<unknown>) => {
      steps.length = 0
      expect(await ask()).toMatchObject({ kind: 'ok' })
      return [...steps]
    }
    expect(await taken(() => jobs.get(context, { jobId: slot }))).toEqual(['jobDetail', 'schedule'])
    expect(await taken(() => jobs.get(context, { jobId: direct }))).toEqual([
      'jobDetail',
      'authority',
    ])
    const key = { operationKey: 'sight-none' }
    expect(await taken(() => jobs.queryCancel(context, { jobId: slot, ...key }))).toEqual([
      'jobDetail',
      'schedule',
      'jobCancel',
    ])
    expect(await taken(() => jobs.queryStart(context, { work, ...key }))).toEqual([
      'authority',
      'jobDetail',
    ])
    const again = { work, operationKey: 'sight-direct' }
    expect(await taken(() => jobs.start(context, again))).toEqual([
      'authority',
      'jobDetail',
      'jobDetail',
    ])
  })
})

describe('the Jobs of a session', { tags: ['slow'], timeout: 300_000 }, () => {
  it('leave out the ones the caller may not see, and are not told at all while one cannot be told', async () => {
    const w = await dispatchWorld({
      programs: { probe: { name: 'probe', run: () => new Promise(() => undefined) } },
      agent: {
        check: async () => ({ kind: 'ready' }),
        start: async () => ({ kind: 'started', executionRef: 'session-9', running: true }),
        inspect: async () => ({ kind: 'running', executionRef: 'session-9' }),
        requestStop: async () => ({ kind: 'sent' }),
      },
    })
    const dispatcher = w.dispatcher()
    try {
      const agentWork = {
        kind: 'agent',
        instruction: { purpose: '写周报' },
        session: {
          mode: 'new',
          agentDefinitionRef: 'coding',
          modes: { permission: 'never', environmentAdoptionRef: 'e', collaboration: 'co-work' },
          workspace: null,
        },
        materials: [],
        returnTo: null,
        resultPolicy: {
          audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
          publication: { kind: 'provider', providerRef: 'p' },
          resultSeriesId: null,
          attention: 'silent',
          archive: { kind: 'none' },
        },
      } as never
      const purpose = { ...everyMinute().purpose, work: agentWork } as never
      await w.create(everyMinute({ purpose }), 'sight-session')
      await dispatcher.startDirect(agentWork, 'sight-agent')
      await dispatcher.round()
      w.time.advance(MINUTE)
      await dispatcher.round()
      const all = { executionRef: 'session-9', limit: 50 }
      const shown = async (get?: ReturnType<typeof refusing>) => {
        const jobs = w.facet(dispatcher, get === undefined ? {} : { queries: { get } })
        const found = await jobs.ofExecution(context, all)
        return found.kind === 'ok' ? found.value.map(job => job.scheduleId === null) : found.error
      }
      expect([...((await shown()) as boolean[])].sort()).toEqual([false, true])
      expect(await shown(refusing('forbidden'))).toEqual([true])
      expect(await shown(refusing('not_found'))).toEqual([true])
      for (const code of ['provider_failure', 'deadline_exceeded', 'dependency_blocked'] as const)
        expect(await shown(refusing(code))).toEqual(errorOf(code))
    } finally {
      await dispatcher.close()
      await w.close()
    }
  })
})
