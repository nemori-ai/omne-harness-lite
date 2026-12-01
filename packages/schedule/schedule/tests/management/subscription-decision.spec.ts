import { describe, expect, it } from 'vitest'
import {
  createScheduleManagementIdentity,
  decideScheduleManagement as decide,
  type ManagementDecisionInput,
} from '@omne-harness/schedule'
import type { ScheduleSubscriptionPlan } from '@omne-harness/schedule-contract'
import { createInput, decisionInput, definition, scheduleId, scope } from './fixtures.ts'

const plan = (label: string): ScheduleSubscriptionPlan => ({
  definition: { ...definition, label },
  subscription: {
    feature: 'tea.daily',
    featureVersion: 1,
    parameters: {},
    staggerOffsetMs: null,
    policyVersion: 'p1',
  },
  staggerWindowMs: 60_000,
})
const asked = {
  kind: 'subscribe',
  input: {
    feature: 'tea.daily',
    parameters: {},
    meta: { operationKey: 'sub', expectedRevision: null },
  },
} as const

describe('a request that carries a subscription', () => {
  it('writes only the definition it planned, and only as a create or a replace', () => {
    const carrying = (input: ManagementDecisionInput, label: string): ManagementDecisionInput => {
      const request = { ...input.request, subscription: { asked, plan: plan(label) } }
      return { ...input, request, operation: createScheduleManagementIdentity(scope, request) }
    }
    const create = createInput()
    const outcomes = [
      decide(carrying(create, definition.label)),
      decide(carrying(create, 'Other')),
      decide(carrying(decisionInput('update'), definition.label)),
    ].map(result =>
      result.kind === 'rejected'
        ? result.error.code
        : [result.kind, result.result.subscription?.feature],
    )
    expect(outcomes).toEqual([['save', 'tea.daily'], 'invalid_input', 'invalid_input'])
    expect(scheduleId).toEqual(create.allocatedId)
  })
})
