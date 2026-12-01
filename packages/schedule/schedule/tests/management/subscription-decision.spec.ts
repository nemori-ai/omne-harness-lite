import { describe, expect, it } from 'vitest'
import {
  createScheduleManagementIdentity,
  decideScheduleManagement as decide,
  type ManagementDecisionInput,
  type ManagementRequest,
} from '@omne-harness/schedule'
import type { ScheduleSubscriptionPlan } from '@omne-harness/schedule-contract'
import { createInput, decisionInput, definition, scheduleId, scope } from './fixtures.ts'
import type { ScheduleCommand } from '@omne-harness/schedule-contract'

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

describe('a schedule a subscription made', () => {
  it('changes its definition only by changing the subscription: replace, a draft revision and patches beyond the label are refused', () => {
    const subscription = {
      feature: 'tea.daily',
      featureVersion: 1,
      parameters: {},
      staggerOffsetMs: 0,
      policyVersion: 'p1',
    }
    const on = (action: ScheduleCommand['action'], control: 'active' | 'draft', patch?: object) => {
      const input = decisionInput(action, control)
      if (input.current === null) throw new Error('fixture')
      const current = { ...input.current, view: { ...input.current.view, subscription } }
      const request =
        patch === undefined
          ? input.request
          : ({ ...input.request, input: { ...input.request.input, patch } } as ManagementRequest)
      const operation = createScheduleManagementIdentity(scope, request)
      const result = decide({ ...input, current, request, operation })
      return result.kind === 'rejected' ? result.error.code : result.kind
    }
    const content = { kind: 'reminderContent', content: { title: null, body: 'x' }, label: null }
    expect([
      on('replace', 'active'),
      on('reviseDraft', 'draft'),
      on('update', 'active', content),
      on('update', 'active'),
      on('pause', 'active'),
      on('stop', 'active'),
    ]).toEqual([
      'invalid_transition',
      'invalid_transition',
      'invalid_transition',
      'save',
      'save',
      'save',
    ])
  })
})
