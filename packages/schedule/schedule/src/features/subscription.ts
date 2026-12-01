import {
  ScheduleDefinitionSchema,
  type ScheduleDefinition,
  type ScheduleDomainError,
  type ScheduleFeature,
  type ScheduleFeatureParameters,
  type ScheduleSubscription,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import { staggerOffsetMs } from './stagger.ts'

export type SubscriptionRefusal = Extract<
  ScheduleDomainError['code'],
  | 'unknown-feature'
  | 'not-controllable'
  | 'invalid-parameters'
  | 'already-subscribed'
  | 'feature-unavailable'
  | 'invalid_input'
  | 'invalid_transition'
>
export type SubscriptionDecision =
  | Readonly<{ kind: 'refused'; code: SubscriptionRefusal; message: string }>
  | Readonly<{
      kind: 'ready'
      definition: ScheduleDefinition
      /** The subscription the schedule keeps, once its identity is known. */
      subscription(scheduleId: string): ScheduleSubscription
    }>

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

function made(
  feature: ScheduleFeature,
  parameters: ScheduleFeatureParameters,
  label: string,
  offsetOf: (scheduleId: string) => number,
): SubscriptionDecision {
  let definition: ScheduleDefinition
  try {
    const parsed = ScheduleDefinitionSchema.safeParse({ ...feature.template(parameters), label })
    if (!parsed.success) return refused('feature-unavailable', 'The template answers no definition')
    definition = parsed.data
  } catch {
    return refused('feature-unavailable', 'The template failed')
  }
  const { name, version, policyVersion } = feature
  return {
    kind: 'ready',
    definition,
    subscription: scheduleId => ({
      feature: name,
      featureVersion: version,
      parameters,
      staggerOffsetMs: offsetOf(scheduleId),
      policyVersion,
    }),
  }
}

/** Subscribing an owner: the feature on the point, controllable, parameters as declared, no live subscription of the owner to it. */
export function decideSubscribe(
  input: Readonly<{
    feature: ScheduleFeature | undefined
    parameters: ScheduleFeatureParameters
    owned: readonly ScheduleView[]
  }>,
): SubscriptionDecision {
  const { feature } = input
  if (feature === undefined) return refused('unknown-feature', 'No such system feature')
  if (!feature.controllable) return refused('not-controllable', 'The feature is not controllable')
  const parameters = featureParameters(feature, input.parameters)
  if (parameters === null) return refused('invalid-parameters', 'Parameters do not match')
  const live = input.owned.some(
    view => view.subscription?.feature === feature.name && !ENDED.has(view.control),
  )
  if (live) return refused('already-subscribed', 'The owner is subscribed to the feature')
  const windowMs = feature.staggerWindowMs
  return made(feature, parameters, feature.title, scheduleId =>
    staggerOffsetMs({
      feature: feature.name,
      scheduleId,
      policyVersion: feature.policyVersion,
      windowMs,
    }),
  )
}

/** Changing the parameters of a subscription: one definition revision of its schedule, by the version it was made with. */
export function decideSubscriptionChange(
  input: Readonly<{
    view: ScheduleView
    feature: ScheduleFeature | undefined
    parameters: ScheduleFeatureParameters
  }>,
): SubscriptionDecision {
  const { view, feature } = input
  const kept = view.subscription
  if (kept === null) return refused('invalid_input', 'The schedule is no subscription')
  if (ENDED.has(view.control)) return refused('invalid_transition', 'The subscription has ended')
  if (feature?.name !== kept.feature || feature.version !== kept.featureVersion)
    return refused('feature-unavailable', 'The version it was made with is not on the point')
  const parameters = featureParameters(feature, input.parameters)
  if (parameters === null) return refused('invalid-parameters', 'Parameters do not match')
  const decision = made(feature, parameters, view.definition.label, () => kept.staggerOffsetMs)
  if (decision.kind === 'refused') return decision
  const { policyVersion } = kept
  return { ...decision, subscription: id => ({ ...decision.subscription(id), policyVersion }) }
}
