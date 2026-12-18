import {
  ScheduleDefinitionSchema,
  type ScheduleCallContext,
  type ScheduleDefinition,
  type ScheduleDomainError,
  type ScheduleFeature,
  type ScheduleFeatureParameters,
  type ScheduleSubscription,
  type ScheduleSubscriptionPlan,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import { staggerOffsetMs } from './stagger.ts'

export type SubscriptionRefusal = Extract<
  ScheduleDomainError['code'],
  | 'unknown_feature'
  | 'not_controllable'
  | 'invalid_parameters'
  | 'already_subscribed'
  | 'feature_unavailable'
  | 'invalid_input'
  | 'invalid_transition'
>
export type SubscriptionDecision =
  | Readonly<{ kind: 'refused'; code: SubscriptionRefusal; message: string }>
  | Readonly<{ kind: 'ready'; plan: ScheduleSubscriptionPlan }>

const ENDED = new Set<ScheduleView['control']>(['stopped', 'exhausted', 'discarded', 'superseded'])
const refused = (code: SubscriptionRefusal, message: string): SubscriptionDecision => ({
  kind: 'refused',
  code,
  message,
})

/** The parameters of a feature with defaults filled in, or null when one is not declared or not of its kind. */
export function featureParameters(
  feature: ScheduleFeature,
  given: ScheduleFeatureParameters,
): ScheduleFeatureParameters | null {
  if (Object.keys(given).some(name => !Object.hasOwn(feature.parameters, name))) return null
  const filled: Record<string, string | number | boolean> = {}
  for (const [name, declared] of Object.entries(feature.parameters)) {
    const value = Object.hasOwn(given, name) ? given[name] : declared.default
    if (typeof value !== declared.kind) return null
    filled[name] = value as string | number | boolean
  }
  return filled
}

async function made(
  feature: ScheduleFeature,
  parameters: ScheduleFeatureParameters,
  label: string,
  kept: ScheduleSubscription | null,
): Promise<SubscriptionDecision> {
  let definition: ScheduleDefinition
  try {
    const built = await Promise.resolve(feature.template(parameters))
    const parsed = ScheduleDefinitionSchema.safeParse({ ...built, label })
    if (!parsed.success) return refused('feature_unavailable', 'The template answers no definition')
    definition = parsed.data
  } catch {
    return refused('feature_unavailable', 'The template failed')
  }
  const subscription = {
    feature: feature.name,
    featureVersion: feature.version,
    parameters,
    staggerOffsetMs: kept?.staggerOffsetMs ?? null,
    policyVersion: kept?.policyVersion ?? feature.policyVersion,
  }
  return {
    kind: 'ready',
    plan: { definition, subscription, staggerWindowMs: feature.staggerWindowMs },
  }
}

/** The subscription a schedule keeps: a plan's offset, or the one computed from the schedule's identity. */
export function plannedSubscription(
  plan: ScheduleSubscriptionPlan,
  scheduleId: string,
): ScheduleSubscription {
  const { feature, policyVersion, staggerOffsetMs: kept } = plan.subscription
  const windowMs = plan.staggerWindowMs
  const offset = kept ?? staggerOffsetMs({ feature, scheduleId, policyVersion, windowMs })
  return { ...plan.subscription, staggerOffsetMs: offset }
}

/** Whether the call is the system assigning a feature to itself: a system actor for a system owner. */
export function assignedBySystem(context: Pick<ScheduleCallContext, 'owner' | 'actor'>): boolean {
  return context.owner.kind === 'system' && context.actor.kind === 'system'
}

/** Subscribing an owner: the feature on the point, controllable or assigned by the system, parameters as declared, no live subscription of the owner to it. */
export async function decideSubscribe(
  input: Readonly<{
    feature: ScheduleFeature | undefined
    parameters: ScheduleFeatureParameters
    owned: readonly ScheduleView[]
    assigned: boolean
  }>,
): Promise<SubscriptionDecision> {
  const { feature } = input
  if (feature === undefined) return refused('unknown_feature', 'No such system feature')
  if (!feature.controllable && !input.assigned)
    return refused('not_controllable', 'The feature is not controllable')
  const parameters = featureParameters(feature, input.parameters)
  if (parameters === null) return refused('invalid_parameters', 'Parameters do not match')
  const live = input.owned.some(
    view => view.subscription?.feature === feature.name && !ENDED.has(view.control),
  )
  if (live) return refused('already_subscribed', 'The owner is subscribed to the feature')
  return made(feature, parameters, feature.title, null)
}

/** Changing the parameters of a subscription: its schedule is replaced, by the version it was made with; the offset stays. */
export async function decideSubscriptionChange(
  input: Readonly<{
    view: ScheduleView
    feature: ScheduleFeature | undefined
    parameters: ScheduleFeatureParameters
  }>,
): Promise<SubscriptionDecision> {
  const { view, feature } = input
  const kept = view.subscription
  if (kept === null) return refused('invalid_input', 'The schedule is no subscription')
  if (ENDED.has(view.control)) return refused('invalid_transition', 'The subscription has ended')
  if (feature?.name !== kept.feature || feature.version !== kept.featureVersion)
    return refused('feature_unavailable', 'The version it was made with is not on the point')
  const parameters = featureParameters(feature, input.parameters)
  if (parameters === null) return refused('invalid_parameters', 'Parameters do not match')
  return made(feature, parameters, view.definition.label, kept)
}
