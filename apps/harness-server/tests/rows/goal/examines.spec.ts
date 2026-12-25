import type { Context } from '@deepseek-ai/cordis'
import type { GoalRecord, GoalRefusal, Goals, Outcome } from '@omne-harness/goal-contract'
import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import { expect, it } from 'vitest'
import { goalStandingOf } from '../../../src/rows/goal/examines.ts'
import { workLinesKey } from '@omne-harness/session-cordis-contract/cordis'

const organization = organizationCodec.parse(`org_${'a'.repeat(26)}`)
const account = accountCodec.parse(`acc_${'1'.repeat(26)}`)
if (!organization.ok || !account.ok) throw new Error('fixture tenant')
const ASKER = { principal: {}, tenant: tenant(organization.value, account.value) }

const standing = (
  read: Outcome<GoalRecord | null, GoalRefusal>,
  voice: object = { kind: 'acts', line: 'session-1' },
) => {
  const goals: Pick<Goals, 'examines' | 'read'> = {
    examines: async () => ({ kind: 'done', value: false, recalled: false }),
    read: async () => read,
  }
  const lines = { voiceOf: async () => voice }
  const get = (key: unknown) => (key === workLinesKey ? lines : goals)
  const ctx = { get } as unknown as Context
  Object.assign(ctx, { root: ctx })
  return goalStandingOf(ctx, ASKER, 'session-1')
}
const active = { state: { status: 'active' } } as GoalRecord

it('a session whose work went on in another one has no goal in progress; one whose goals cannot be read is not told so', async () => {
  const none = { ok: { examining: false, goalActive: false, agentSetsGoal: false } }
  expect(await standing({ kind: 'done', value: null, recalled: false })).toEqual(none)
  const read = { kind: 'done', value: active, recalled: false } as const
  expect(await standing(read)).toEqual({ ok: { ...none.ok, goalActive: true } })
  expect(await standing(read, { kind: 'moved', to: 'session-2' })).toEqual(none)
  expect(await standing(read, { kind: 'unavailable' })).toHaveProperty('failure')
  expect(await standing({ kind: 'basis-unavailable' })).toHaveProperty('failure')
  expect(await standing({ kind: 'refused', reason: { kind: 'denied' } })).toHaveProperty('failure')
})
