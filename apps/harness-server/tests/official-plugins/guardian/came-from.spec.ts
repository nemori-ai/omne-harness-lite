import type { ScheduleJobDetail } from '@omne-harness/schedule-contract'
import { describe, expect, it } from 'vitest'
import { jobOf, writtenBy } from '../../../src/official-plugins/guardian/came-from.ts'

const PURPOSE = '每天夜里把 dev 推到 staging'
const HUMAN = { kind: 'human', actorRef: 'me' }
const AGENT = { kind: 'agent', actorRef: 'a' }
const drafted = {
  kind: 'agent',
  actorRef: 'a',
  originatingSessionRef: 'drafting',
  originatingCallRef: 'c',
}
const createdAt = '2026-12-31T10:00:00.000Z'
const ok = (value: unknown) => ({ kind: 'ok', value })
const error = { kind: 'error', error: { code: 'provider_failure' } }

type Revisions = readonly (readonly [string, object])[]
const queries = (author: object, revisions: Revisions, more: object = {}) =>
  ({
    get: async () => ok({ author, createdAt }),
    revisions: async () =>
      ok({ items: revisions.map(([action, actor]) => ({ action, actor })), nextCursor: null }),
    ...more,
  }) as unknown as Parameters<typeof writtenBy>[0]
const by = (...given: Parameters<typeof queries>) =>
  writtenBy(queries(...given), {} as never, 'schedule' as never)

describe('who wrote what a schedule is for', () => {
  it('is the person only where they wrote it every time it was written', async () => {
    const written: Revisions = [
      ['create', HUMAN],
      ['pause', AGENT],
      ['update', HUMAN],
    ]
    expect(await by(HUMAN, written)).toEqual({ by: 'person' })
    for (const action of ['update', 'reviseDraft', 'replace', 'create'])
      expect(await by(HUMAN, [...written, [action, AGENT]])).toEqual({ by: null })
  })

  it('is the agent that drafted it, though a person let it go', async () => {
    const atMs = Date.parse(createdAt)
    expect(
      await by(drafted, [
        ['create', AGENT],
        ['promote', HUMAN],
      ]),
    ).toEqual({ by: { session: 'drafting', atMs } })
    expect(await by({ kind: 'system', principalRef: 's' }, [])).toEqual({ by: null })
  })

  it('is not known where the schedule or any revision of it cannot be read', async () => {
    expect(await by(HUMAN, [], { get: async () => error })).toBeNull()
    expect(await by(HUMAN, [], { revisions: async () => error })).toBeNull()
    const more = { revisions: async () => ok({ items: [], nextCursor: 'more' }) }
    expect(await by(HUMAN, [], more)).toBeNull()
  })
})

describe('the job a session works for now', () => {
  const job = (change: object = {}) =>
    ({
      run: { origin: 'due', startedAt: createdAt, endedAt: null },
      scheduleId: 'schedule',
      purpose: {
        kind: 'execution',
        work: { kind: 'agent', instruction: { purpose: PURPOSE } },
      },
      ...change,
    }) as unknown as ScheduleJobDetail
  const of = (found: unknown) =>
    jobOf(
      { ofExecution: async () => found as never },
      queries(HUMAN, [['create', HUMAN]]),
      {} as never,
      'work',
    )

  it('is what it is for, and who wrote that', async () => {
    expect(await of(ok([job()]))).toEqual({ kind: 'job', purpose: PURPOSE, by: 'person' })
    const run = { startedAt: createdAt, endedAt: null }
    const started = (origin: string) => ok([job({ scheduleId: null, run: { ...run, origin } })])
    expect(await of(started('human'))).toMatchObject({ by: 'person' })
    expect(await of(started('agent'))).toMatchObject({ by: null })
  })

  it('is none once it ended, before it began, where it is a program, or where there is none', async () => {
    const over = { origin: 'due', startedAt: createdAt, endedAt: createdAt }
    const waiting = { origin: 'due', startedAt: null, endedAt: null }
    const program = { kind: 'execution', work: { kind: 'program' } }
    const none = [[], [job({ run: over })], [job({ run: waiting })], [job({ purpose: program })]]
    for (const jobs of none) expect(await of(ok(jobs))).toBeUndefined()
  })

  it('is not known where the jobs cannot be read', async () => {
    expect(await of(error)).toBeNull()
  })
})
