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
