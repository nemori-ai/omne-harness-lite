import type { AimFound, AimNow } from '@omne-harness/schedule-contract'
import { describe, expect, it } from 'vitest'
import { identitiesOf } from '@omne-harness/schedule-session'
import { jobOf, OWNER, TENANT, world } from './world.ts'

const PATHS = ['new', 'existing'] as const
const NOBODY = 'nothing here can give the work of a session an aim'
const AWAY = 'what gives the work of a session its aim is not here now'
const GOING: AimNow = { end: null, handing: false, since: null, deliverables: [] }
const own = (change: Partial<AimNow>): AimFound => ({ kind: 'own', aim: { ...GOING, ...change } })
const found = (value: AimFound) => ({ find: async () => ({ kind: 'read', value }) as const })

describe.each(PATHS)('work for a session (%s) where nobody can set an aim', path => {
  it('is accepted, and a Job of it is blocked with the reason: no session is made for it, and it ends neither way', async () => {
    const w = world('absent')
    const executor = w.of[path]
    expect(await executor.accepts?.(jobOf(path).work, OWNER)).toEqual({ kind: 'accepted' })
    expect(await executor.check(jobOf(path))).toEqual({ kind: 'unavailable', reason: NOBODY })
    expect(await executor.start(jobOf(path))).toEqual({
      kind: 'notStarted',
      recoverable: true,
      reason: NOBODY,
    })
    expect(w.created).toEqual([])
  })

  it('that is only away is not known: nothing is accepted, started or told to have ended', async () => {
    const w = world('away')
    const executor = w.of[path]
    const unknown = { kind: 'unknown', reason: AWAY }
    expect(await executor.accepts?.(jobOf(path).work, OWNER)).toEqual(unknown)
    expect(await executor.check(jobOf(path))).toEqual(unknown)
    expect(await executor.start(jobOf(path))).toEqual(unknown)
    expect(w.created).toEqual([])
  })

  it.each(['absent', 'away'] as const)(
    'that started before is not known while they are %s: it neither ends nor is stopped, and leaves no account',
    async there => {
      const executor = world(there).of[path]
      const running = jobOf(path, 'session-9')
      expect(await executor.inspect(running)).toMatchObject({ kind: 'unknown' })
      expect(await executor.requestStop(running, 'graceful')).toMatchObject({ kind: 'unknown' })
      expect(await executor.describe?.(running)).toBeNull()
    },
  )
})

describe.each(PATHS)('the aim of a Job in a session (%s)', path => {
  const ids = identitiesOf(jobOf(path), path === 'new' ? undefined : 'session-9')
  const at = {
    principal: 'schedule',
    tenant: TENANT,
    session: ids?.session,
    operation: 'schedule-job:job-1',
  }

  it('is set as schedule, by the operation of the Job, with the instruction as it was written and the Job of the period before', async () => {
    const w = world()
    expect(await w.of[path].start(jobOf(path))).toMatchObject({ kind: 'started' })
    expect(w.sent('set').map(each => each.input)).toEqual([
      {
        ...at,
        by: 'schedule-job:job-1',
        instruction: 'as it was written',
        prior: { session: 'session-0', operation: 'schedule-job:job-0' },
      },
    ])
  })

  it.each([
    ['there was none', async () => ({ kind: 'read', value: null }) as const],
    ['it cannot be read', async () => ({ kind: 'unavailable' }) as const],
    ['the read fails', () => Promise.reject(new Error('no store'))],
  ])('is set without the Job of the period before when %s', async (_, prior) => {
    const w = world({}, prior)
    expect(await w.of[path].start(jobOf(path))).toMatchObject({ kind: 'started' })
    expect(w.sent('set')).toMatchObject([{ input: { prior: null } }])
  })

  it('of a Job of no schedule asks for none before it', async () => {
    const asked: unknown[] = []
    const w = world({}, async input => (asked.push(input), { kind: 'read', value: null }))
    await w.of[path].start({ ...jobOf(path), scheduleId: null })
    expect(asked).toEqual([])
    await w.of[path].start(jobOf(path))
    expect(asked).toEqual([{ tenant: TENANT, scheduleId: 'sched-1', jobId: 'job-1' }])
  })

  it('is judged as written and then by the tenant, and a refusal of either is the answer', async () => {
    const work = jobOf(path).work
    const w = world()
    expect(await w.of[path].accepts?.(work, OWNER)).toEqual({ kind: 'accepted' })
    expect(w.sent('check').map(each => each.input)).toEqual([
      { tenant: null, instruction: 'as it was written' },
      { tenant: TENANT, instruction: 'as it was written' },
    ])
    const refuses = (whom: string | null) =>
      world({
        check: async ({ tenant }) =>
          tenant === whom ? { kind: 'refused', reason: 'no' } : { kind: 'valid' },
      }).of[path].accepts?.(work, OWNER)
    const refused = { kind: 'refused', reason: 'instruction: no' }
    expect(await refuses(null)).toEqual(refused)
    expect(await refuses(TENANT)).toEqual(refused)
  })

  it.each([
    [
      'refused',
      { kind: 'refused', reason: 'goal: denied' },
      { recoverable: false, reason: 'goal: denied' },
    ],
    ['not known', { kind: 'unknown' }, { kind: 'unknown' }],
  ] as const)('that is %s when it is set says so of the start', async (_, answer, start) => {
    expect(await world({ set: async () => answer }).of[path].start(jobOf(path))).toMatchObject(
      start,
    )
  })

  it.each([
    [{ report: 'succeeded', reason: 'achieved' }, true],
    [{ report: 'failed', reason: 'stalled' }, false],
    [{ report: 'stopped', reason: 'cancelled' }, false],
  ] as const)('ends the Job as it ended: %j leaves a result: %s', async (end, result) => {
    const executor = world(found(own({ end }))).of[path]
    expect(await executor.inspect(jobOf(path, 'x'))).toEqual({ kind: 'ended', result, ...end })
  })

  it('goes on while its next words are still to come, and is aborted when nothing will go on with it', async () => {
    const waiting = world(found(own({ handing: true })))
    expect(await waiting.of[path].inspect(jobOf(path, 'x'))).toMatchObject({ kind: 'running' })
    expect(waiting.sent('stop')).toEqual([])
    const left = world({
      ...found(own({})),
      stop: async () => ({ kind: 'done', end: { report: 'failed', reason: 'aborted' } }),
    })
    expect(await left.of[path].inspect(jobOf(path, 'x'))).toMatchObject({ reason: 'aborted' })
    expect(left.sent('stop').map(each => each.input)).toEqual([{ ...at, how: 'abort' }])
  })

  it('is cancelled by a stop only while it goes on and is that of the Job', async () => {
    const stops = async (value: AimFound) => {
      const w = world(found(value))
      expect(await w.of[path].requestStop(jobOf(path, 'x'), 'graceful')).toEqual({
        kind: 'confirmed',
      })
      return w.sent('stop').map(each => each.input)
    }
    expect(await stops(own({}))).toEqual([{ ...at, how: 'cancel' }])
    expect(await stops(own({ end: { report: 'succeeded', reason: 'achieved' } }))).toEqual([])
    expect(await stops({ kind: 'another' })).toEqual([])
  })

  it('tells where its work began and what it left', async () => {
    const since = { session: 'session-0', after: '41' }
    const w = world(found(own({ since, deliverables: ['report.md'] })))
    expect(await w.of[path].describe?.(jobOf(path, 'x'))).toMatchObject({
      session: 'session-0',
      since: '41',
      run: 'run-1',
      outcome: null,
      deliverables: ['report.md'],
    })
  })
})

describe('a session that exists', () => {
  it('is not taken from the aim of another that goes on there', async () => {
    const w = world(found({ kind: 'another' }))
    expect(await w.of.existing.start(jobOf('existing'))).toEqual({
      kind: 'notStarted',
      recoverable: true,
      reason: 'the session already has a goal in progress',
    })
    expect(w.sent('set')).toEqual([])
    const late = world({ set: async () => ({ kind: 'taken' }) })
    expect(await late.of.existing.start(jobOf('existing'))).toMatchObject({ recoverable: true })
  })

  it('has a round of its own opened by the setting: one another input opened is left, and the aim just set is cancelled', async () => {
    const w = world({ opened: () => false })
    expect(await w.of.existing.start(jobOf('existing'))).toMatchObject({ busy: true })
    expect(w.sent('opened').map(each => each.input)).toEqual([
      { tenant: TENANT, session: 'session-9', start: 'start-1', inputs: ['in-1'] },
    ])
    expect(w.sent('stop')).toMatchObject([{ input: { how: 'cancel' } }])
  })

  it('takes no work while an input waits in it for a person, though nothing opens a round by itself', async () => {
    const w = world({}, undefined, { quiet: true, free: false })
    expect(await w.of.existing.start(jobOf('existing'))).toMatchObject({ busy: true })
    expect(w.sent('set')).toEqual([])
  })

  it('does not ask who opened the round when the setting was recalled', async () => {
    const w = world({ set: async () => ({ kind: 'set', start: null }) })
    expect(await w.of.existing.start(jobOf('existing'))).toMatchObject({ kind: 'started' })
    expect(w.sent('opened')).toEqual([])
  })
})
