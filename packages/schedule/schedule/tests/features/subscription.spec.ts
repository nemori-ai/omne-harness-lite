import {
  ScheduleFeatureInfoSchema,
  ScheduleViewSchema,
  type ScheduleControl,
  type ScheduleFeature,
  type ScheduleFeatureParameters,
  type ScheduleSubscription,
} from '@omne-harness/schedule-contract'
import { describe, expect, it } from 'vitest'
import {
  decideSubscribe,
  decideSubscriptionChange,
  plannedSubscription,
  staggerOffsetMs,
} from '../../src/index.ts'
import { definition, record } from '../management/fixtures.ts'

const info = ScheduleFeatureInfoSchema.parse({
  name: 'tea.daily',
  version: 2,
  title: 'Daily tea',
  description: 'Reminds to make tea',
  controllable: true,
  parameters: {
    body: { kind: 'string', title: 'What to say', default: 'Make tea' },
    loud: { kind: 'boolean', title: 'Loud', default: false },
  },
  staggerWindowMs: 60_000,
  policyVersion: 'p1',
})
const { label: _label, ...rest } = definition
const feature: ScheduleFeature = {
  ...info,
  template: parameters => ({
    ...rest,
    purpose: { ...rest.purpose, content: { title: null, body: String(parameters['body']) } },
  }),
}
const id = '00000000-0000-4000-8000-000000000001'
const subscribed = (control: ScheduleControl = 'active', kept?: Partial<ScheduleSubscription>) =>
  ScheduleViewSchema.parse({
    ...record(control).view,
    subscription: {
      feature: 'tea.daily',
      featureVersion: 2,
      parameters: { body: 'Make tea', loud: false },
      staggerOffsetMs: 1234,
      policyVersion: 'p1',
      ...kept,
    },
  })
const subscribe = (
  over: Partial<ScheduleFeature> | 'absent' = {},
  parameters: ScheduleFeatureParameters = {},
  owned = [record().view],
  assigned = false,
) =>
  decideSubscribe({
    feature: over === 'absent' ? undefined : { ...feature, ...over },
    parameters,
    owned,
    assigned,
  })
const outcome = (decision: Awaited<ReturnType<typeof decideSubscribe>>) =>
  decision.kind === 'refused'
    ? decision.code
    : { definition: decision.plan.definition, subscription: plannedSubscription(decision.plan, id) }
const withBody = (body: string) => ({
  ...definition,
  label: 'Daily tea',
  purpose: { ...definition.purpose, content: { title: null, body } },
})

describe('subscribe', () => {
  it('refuses a feature not on the point', async () => {
    expect(outcome(await subscribe('absent'))).toEqual('unknown_feature')
  })
  it('refuses a feature the owner cannot control, unless the system assigns it to itself', async () => {
    const assigned = outcome(await subscribe({ controllable: false }, {}, [record().view], true))
    expect([outcome(await subscribe({ controllable: false })), assigned]).toEqual([
      'not_controllable',
      outcome(await subscribe()),
    ])
  })
  it('makes the definition from the template, with defaults and a stored offset', async () => {
    const offset = staggerOffsetMs({
      feature: 'tea.daily',
      scheduleId: id,
      policyVersion: 'p1',
      windowMs: 60_000,
    })
    expect(outcome(await subscribe({}, { body: 'Green tea' }))).toEqual({
      definition: withBody('Green tea'),
      subscription: {
        feature: 'tea.daily',
        featureVersion: 2,
        parameters: { body: 'Green tea', loud: false },
        staggerOffsetMs: offset,
        policyVersion: 'p1',
      },
    })
  })
  it('refuses parameters not declared or not of their kind', async () => {
    expect([
      outcome(await subscribe({}, { colour: 'red' })),
      outcome(await subscribe({}, { loud: 'yes' })),
    ]).toEqual(['invalid_parameters', 'invalid_parameters'])
  })
  it('refuses a second live subscription, and takes a new one after the first ended', async () => {
    const live = await Promise.all(
      (['active', 'paused', 'draft'] as const).map(async control =>
        outcome(await subscribe({}, {}, [record().view, subscribed(control)])),
      ),
    )
    const ended = await Promise.all(
      (['stopped', 'exhausted', 'discarded', 'superseded'] as const).map(async control => {
        const decision = await subscribe({}, {}, [subscribed(control)])
        return decision.kind
      }),
    )
    expect({ live, ended }).toEqual({
      live: ['already_subscribed', 'already_subscribed', 'already_subscribed'],
      ended: ['ready', 'ready', 'ready', 'ready'],
    })
  })
  it('answers feature_unavailable when the template throws or answers out of shape', async () => {
    const throws = await subscribe({
      template: () => {
        throw new Error('broken')
      },
    })
    const bad = await subscribe({
      template: () => ({ ...rest, limits: { eligibleLimit: 5 } }) as never,
    })
    expect([outcome(throws), outcome(bad)]).toEqual(['feature_unavailable', 'feature_unavailable'])
  })

  it('awaits a template returned by a guest plugin as a promise', async () => {
    const promised = await subscribe(
      {
        template: (async (parameters: ScheduleFeatureParameters) => ({
          ...rest,
          purpose: { ...rest.purpose, content: { title: null, body: String(parameters['body']) } },
        })) as unknown as ScheduleFeature['template'],
      },
      { body: 'Mint tea' },
    )
    expect(outcome(promised)).toMatchObject({ definition: withBody('Mint tea') })
  })
})

describe('change a subscription', () => {
  const change = async (
    view = subscribed(),
    over: Partial<ScheduleFeature> | 'absent' = {},
    parameters: ScheduleFeatureParameters = { body: 'Black tea' },
  ) =>
    outcome(
      await decideSubscriptionChange({
        view,
        feature: over === 'absent' ? undefined : { ...feature, ...over },
        parameters,
      }),
    )
  it('revises the definition, keeps the offset and the policy version', async () => {
    expect(
      await change(subscribed('active', { policyVersion: 'p0' }), { policyVersion: 'p1' }),
    ).toEqual({
      definition: { ...withBody('Black tea'), label: 'Tea' },
      subscription: {
        feature: 'tea.daily',
        featureVersion: 2,
        parameters: { body: 'Black tea', loud: false },
        staggerOffsetMs: 1234,
        policyVersion: 'p0',
      },
    })
  })
  it('answers feature_unavailable when the version it was made with is gone, and changes nothing', async () => {
    expect(
      await Promise.all([change(subscribed(), 'absent'), change(subscribed(), { version: 3 })]),
    ).toEqual(['feature_unavailable', 'feature_unavailable'])
  })
  it('refuses a subscription that ended, a schedule that is none, and parameters out of kind', async () => {
    expect(
      await Promise.all([
        change(subscribed('stopped')),
        change(record().view),
        change(subscribed(), {}, { loud: 1 }),
      ]),
    ).toEqual(['invalid_transition', 'invalid_input', 'invalid_parameters'])
  })
})
