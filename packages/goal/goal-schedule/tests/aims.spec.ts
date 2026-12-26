import { describe, expect, it } from 'vitest'
import { createGoalAims } from '@omne-harness/goal-schedule'
import { GOAL_SOURCES } from '@omne-harness/goal-session'
import { tenantCodec } from '@omne-harness/legal-identity'
import { sourceRequestIdentities, type SessionId } from '@omne-harness/session-contract'

const text = JSON.stringify({
  organization: `org_${'a'.repeat(26)}`,
  account: `acc_${'1'.repeat(26)}`,
})
const parsed = tenantCodec.parse(text)
if (!parsed.ok) throw new Error('fixture tenant')
const tenant = parsed.value
const startOf = (session: string, request: string) =>
  sourceRequestIdentities({
    tenant,
    source: GOAL_SOURCES.start,
    request,
    session: session as SessionId,
  }).input

const aims = createGoalAims({ goals: () => undefined, rules: async () => null })

describe('whether a round is the one a setting opened', () => {
  const START = startOf('session-1', 'start/1/1')
  const opened = (inputs: readonly string[], change: object = {}) =>
    aims.opened({ tenant: text, session: 'session-1', start: 'start/1/1', inputs, ...change })

  it('is only when it began with the start reminder of that goal alone', () => {
    expect(opened([START])).toBe(true)
    expect(opened(['in-other'])).toBe(false)
    expect(opened([START, 'in-other'])).toBe(false)
    expect(opened(['in-other', START])).toBe(false)
    expect(opened([])).toBe(false)
  })

  it('is told by the request, the session and the tenant', () => {
    expect(opened([START], { start: 'start/2/3' })).toBe(false)
    expect(opened([START], { session: 'session-2' })).toBe(false)
    expect(opened([START], { tenant: 'nobody' })).toBe(false)
  })
})

it('knows nothing while the goals are not here, and does not take that for no aim', async () => {
  const at = { principal: 'schedule', tenant: text, session: 's', operation: 'schedule-job:1' }
  expect(await aims.find(at)).toEqual({ kind: 'unavailable' })
  expect(await aims.stop({ ...at, how: 'cancel' })).toEqual({ kind: 'unknown' })
  const set = { ...at, by: 'schedule-job:1', instruction: {}, prior: null }
  expect(await aims.set(set)).toEqual({ kind: 'unknown' })
  expect(await aims.check({ tenant: text, instruction: {} })).toMatchObject({ kind: 'unavailable' })
  expect(await aims.check({ tenant: null, instruction: {} })).toMatchObject({ kind: 'refused' })
})

describe('what the goals answer, in the words of a schedule', () => {
  const at = { principal: 'schedule', tenant: text, session: 's', operation: 'schedule-job:1' }
  const over = (goals: object) =>
    createGoalAims({ goals: () => goals as never, rules: async () => null })
  const set = (goals: object, prior: { session: string; operation: string } | null = null) =>
    over(goals).set({ ...at, by: 'schedule-job:1', instruction: {}, prior })
  const refuses = (reason: object) => ({ write: async () => ({ kind: 'refused', reason }) })

  it('is taken only by a goal in progress; any other refusal says why', async () => {
    expect(await set(refuses({ kind: 'state', reason: 'goal-in-progress' }))).toEqual({
      kind: 'taken',
    })
    expect(await set(refuses({ kind: 'state', reason: 'no-goal' }))).toEqual({
      kind: 'refused',
      reason: 'goal: state',
    })
    const issues = [{ entry: 'A1', field: 'evidence', problem: 'none' }]
    expect(await set(refuses({ kind: 'invalid', issues }))).toEqual({
      kind: 'refused',
      reason: 'goal: A1.evidence: none',
    })
  })

  it('gives the start of the goal it set, and none when the setting was recalled', async () => {
    const done = (recalled: boolean) => ({
      write: async () => ({
        kind: 'done',
        recalled,
        value: { state: { generation: 2 }, version: 5 },
      }),
    })
    expect(await set(done(false))).toEqual({ kind: 'set', start: 'start/2/5' })
    expect(await set(done(true))).toEqual({ kind: 'set', start: null })
  })

  it('is set all the same when the goal of the period before cannot be read or is of another', async () => {
    const written: unknown[] = []
    const goals = (read: () => Promise<unknown>) => ({
      read,
      write: async (_: unknown, input: { priorContext: unknown }) => {
        written.push(input.priorContext)
        return { kind: 'refused', reason: { kind: 'denied' } }
      },
    })
    const prior = { session: 's-0', operation: 'schedule-job:0' }
    await set(
      goals(async () => ({ kind: 'done', value: null })),
      prior,
    )
    await set(
      goals(async () => ({ kind: 'basis-unavailable' })),
      prior,
    )
    await set(
      goals(async () => ({ kind: 'done', value: { history: [] } })),
      prior,
    )
    await set(
      goals(async () => Promise.reject(new Error('no store'))),
      prior,
    )
    expect(written).toEqual([null, null, null, null])
  })

  it('finds no aim where there is no goal, and stops one that is not settled without an end', async () => {
    const none = { read: async () => ({ kind: 'done', value: null }) }
    expect(await over(none).find(at)).toEqual({ kind: 'read', value: { kind: 'none' } })
    const stops = (value: unknown) =>
      over({ command: async () => ({ kind: 'done', value }) }).stop({ ...at, how: 'cancel' })
    expect(await stops(null)).toEqual({ kind: 'done', end: null })
    expect(await stops({ state: { status: 'active' } })).toEqual({ kind: 'done', end: null })
    const settled = { status: 'settled', outcome: { kind: 'cancelled' } }
    expect(await stops({ state: settled })).toEqual({
      kind: 'done',
      end: { report: 'stopped', reason: 'cancelled' },
    })
  })
})
