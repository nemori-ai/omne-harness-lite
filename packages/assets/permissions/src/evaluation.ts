import { unique, validDefinition, validRule } from './definition.ts'
import {
  PermissionEvaluationSchema,
  type PermissionDefinition,
  type PermissionEvaluation,
  type PermissionInputFailure,
  type PermissionScope,
  type PermissionDefinitionRef,
  type PermissionRule,
} from './schema.ts'

const layers = ['organization', 'tenant', 'session'] as const
export type PermissionEvidence = {
  scope: PermissionScope
  definition: PermissionDefinitionRef
  capabilityId: string
  enforcementKey: string
  sourceRefs: string[]
  revisionVector: { axis: string; sourceRef: string; revision: string }[]
}
export type PermissionEvaluationResult =
  | ({
      kind: 'effective'
      value: string
      permitsOperation: boolean
      allowedSet: string[]
      selection: 'pick' | 'nearest' | 'let-through'
    } & PermissionEvidence)
  | ({
      kind: 'denied'
      reason: 'active-prohibition' | 'empty-bound'
      allowedSet: string[] | null
    } & PermissionEvidence)
  | ({ kind: 'unavailable'; missingBasis: string[] } & PermissionEvidence)
  | PermissionInputFailure

function same<T>(left: T, right: T): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}
function validSourceBindings(input: PermissionEvaluation): boolean {
  for (const layer of layers) {
    const source = input.sources[layer]
    if (source.kind !== 'available') continue
    if (!same(source.scope, input.scope) || !same(source.definition, input.definition)) return false
    if (layer === 'organization' && input.scope.organizationId === null) return false
    if (layer === 'session' && input.scope.sessionId === null) return false
  }
  return true
}
function validBindings(input: PermissionEvaluation): boolean {
  if (!validSourceBindings(input)) return false
  return input.constraints.every(
    constraint =>
      constraint.kind !== 'available' ||
      (same(constraint.scope, input.scope) &&
        constraint.capabilityId === input.capabilityId &&
        constraint.enforcementKey === input.enforcementKey),
  )
}
function validRules(input: PermissionEvaluation, definition: PermissionDefinition): boolean {
  const ids = definition.values.map(value => value.id)
  const sourcesValid = layers.every(layer => {
    const source = input.sources[layer]
    return (
      source.kind !== 'available' ||
      (definition.assignmentLayers.includes(layer) &&
        validRule(source.rule, ids, definition.targeted === true))
    )
  })
  const boundsValid = input.constraints.every(
    constraint =>
      constraint.kind !== 'available' ||
      constraint.effect.kind !== 'bound' ||
      validRule({ pick: null, allowedSet: constraint.effect.allowedSet }, ids),
  )
  return sourcesValid && boundsValid
}
function validate(input: PermissionEvaluation): PermissionInputFailure | undefined {
  if (!validBindings(input)) return { kind: 'invalid-input', reason: 'binding' }
  if (
    !unique(input.requiredConstraintIds) ||
    !unique(input.constraints.map(constraint => constraint.id))
  )
    return { kind: 'invalid-input', reason: 'rule' }
  if (input.declaration.kind !== 'available') return undefined
  const definition = input.declaration.definition
  if (!validDefinition(definition)) return { kind: 'invalid-input', reason: 'definition' }
  if (
    !same(definition.reference, input.definition) ||
    definition.capabilityId !== input.capabilityId ||
    definition.enforcementKey !== input.enforcementKey
  )
    return { kind: 'invalid-input', reason: 'binding' }
  return validRules(input, definition) ? undefined : { kind: 'invalid-input', reason: 'rule' }
}
function evidence(input: PermissionEvaluation): PermissionEvidence {
  const revisionVector = [
    { axis: 'adoption', sourceRef: input.scope.logicalServiceId, revision: input.adoptionRevision },
    { axis: 'target', sourceRef: input.scope.targetId, revision: input.targetRevision },
  ]
  if (input.declaration.kind === 'available')
    revisionVector.push({
      axis: 'definition',
      sourceRef: input.definition.itemId,
      revision: input.definition.revision,
    })
  for (const layer of layers) {
    const source = input.sources[layer]
    if (source.kind === 'unavailable') continue
    revisionVector.push({
      axis: layer,
      sourceRef: source.kind === 'absent' ? layer : source.sourceRef,
      revision: source.revision,
    })
  }
  for (const constraint of input.constraints) {
    if (constraint.kind === 'available')
      revisionVector.push({
        axis: `constraint/${constraint.id}`,
        sourceRef: constraint.sourceRef,
        revision: constraint.revision,
      })
  }
  if (input.letThrough !== undefined)
    revisionVector.push({ axis: 'let-through', ...input.letThrough })
  return {
    scope: input.scope,
    definition: input.definition,
    capabilityId: input.capabilityId,
    enforcementKey: input.enforcementKey,
    sourceRefs: [...new Set(revisionVector.map(entry => entry.sourceRef))],
    revisionVector,
  }
}
function missingSources(input: PermissionEvaluation): string[] {
  const missing: string[] = []
  if (input.declaration.kind === 'unavailable')
    missing.push(`declaration/${input.declaration.sourceRef}`)
  for (const layer of layers) if (input.sources[layer].kind === 'unavailable') missing.push(layer)
  for (const id of input.requiredConstraintIds)
    if (
      !input.constraints.some(constraint => constraint.id === id && constraint.kind === 'available')
    )
      missing.push(`constraint/${id}`)
  for (const constraint of input.constraints)
    if (constraint.kind === 'unavailable' && !missing.includes(`constraint/${constraint.id}`))
      missing.push(`constraint/${constraint.id}`)
  return missing
}
// A layer picks for the target of the action first, when it has a pick for it within its own allowed set.
export function permissionLayerRule(
  rule: PermissionRule,
  target: string | undefined,
): PermissionRule {
  const own =
    target === undefined ? undefined : rule.targets?.find(entry => entry.target === target)
  const legal =
    own !== undefined && (rule.allowedSet === null || rule.allowedSet.includes(own.pick))
  return { pick: legal ? own.pick : rule.pick, allowedSet: rule.allowedSet }
}
function layerRules(input: PermissionEvaluation): PermissionRule[] {
  return layers.flatMap(layer => {
    const source = input.sources[layer]
    return source.kind === 'available' ? [permissionLayerRule(source.rule, input.target)] : []
  })
}
function knownRules(input: PermissionEvaluation) {
  const defaults =
    input.declaration.kind === 'available'
      ? [permissionLayerRule(input.declaration.definition.defaultRule, input.target)]
      : []
  return [...defaults, ...layerRules(input)]
}
function activeProhibition(input: PermissionEvaluation): boolean {
  if (
    input.constraints.some(
      constraint => constraint.kind === 'available' && constraint.effect.kind === 'prohibition',
    )
  )
    return true
  if (input.declaration.kind !== 'available') return false
  const denied = input.declaration.definition.values
    .filter(value => !value.permitsOperation)
    .map(value => value.id)
  return layerRules(input).some(rule => rule.pick !== null && denied.includes(rule.pick))
}
function within(input: PermissionEvaluation, bounds: readonly string[][]): string[] | undefined {
  if (bounds.some(bound => bound.length === 0)) return []
  const universe =
    input.declaration.kind === 'available'
      ? input.declaration.definition.values.map(value => value.id)
      : bounds[0]
  return universe?.filter(value => bounds.every(bound => bound.includes(value)))
}
const locksOf = (input: PermissionEvaluation): string[][] =>
  knownRules(input).flatMap(rule => (rule.allowedSet === null ? [] : [rule.allowedSet]))
function allowedValues(input: PermissionEvaluation): string[] | undefined {
  const external = input.constraints.flatMap(constraint =>
    constraint.kind === 'available' && constraint.effect.kind === 'bound'
      ? [constraint.effect.allowedSet]
      : [],
  )
  return within(input, [...locksOf(input), ...external])
}
function nearest(
  definition: PermissionDefinition,
  allowed: string[],
  anchor: string,
): string | undefined {
  const comparison = definition.comparison
  if (comparison === null) return undefined
  const ids = definition.values.map(value => value.id)
  const anchorIndex = ids.indexOf(anchor)
  let best: { value: string; distance: number; rank: number } | undefined
  for (const value of allowed) {
    const distance = comparison.distances[ids.indexOf(value)]?.[anchorIndex]
    if (distance === undefined) return undefined
    const rank = comparison.strictOrder.indexOf(value)
    if (!best || distance < best.distance || (distance === best.distance && rank < best.rank))
      best = { value, distance, rank }
  }
  return best?.value
}
type Chosen = Readonly<{ value: string; selection: 'pick' | 'nearest' }>

/** What the layers come to within their own locks: an external bound has no part in choosing. */
function chosen(input: PermissionEvaluation, definition: PermissionDefinition): Chosen | undefined {
  const governed = within(input, locksOf(input)) ?? []
  const picks = knownRules(input)
    .flatMap(rule => (rule.pick === null ? [] : [rule.pick]))
    .reverse()
  const legal = picks.find(value => governed.includes(value))
  if (legal !== undefined) return { value: legal, selection: 'pick' }
  const value = picks[0] === undefined ? undefined : nearest(definition, governed, picks[0])
  return value === undefined ? undefined : { value, selection: 'nearest' }
}
/** An external bound only takes away: a value it does not admit gives way to the next stricter one it does, null when there is none. */
function heldDown(
  definition: PermissionDefinition,
  allowed: readonly string[],
  own: Chosen,
): Chosen | null | undefined {
  if (allowed.includes(own.value)) return own
  const order = definition.comparison?.strictOrder
  if (order === undefined) return undefined
  const value = order.slice(0, order.indexOf(own.value)).findLast(each => allowed.includes(each))
  return value === undefined ? null : { value, selection: 'nearest' }
}
/** The least strict value, where a person let the action through for who acts: every layer and bound has to admit it, and the session may not say otherwise. */
function letThrough(
  input: PermissionEvaluation,
  definition: PermissionDefinition,
  allowed: readonly string[],
): string | undefined {
  const { session } = input.sources
  const isSaid =
    session.kind === 'available' && permissionLayerRule(session.rule, input.target).pick !== null
  const widest = definition.comparison?.strictOrder.at(-1)
  return input.letThrough === undefined ||
    isSaid ||
    widest === undefined ||
    !allowed.includes(widest)
    ? undefined
    : widest
}
function select(
  input: PermissionEvaluation,
  definition: PermissionDefinition,
  allowedSet: string[],
  basis: PermissionEvidence,
): PermissionEvaluationResult {
  const own = chosen(input, definition)
  const held = own && heldDown(definition, allowedSet, own)
  if (held === null) return { kind: 'denied', reason: 'empty-bound', allowedSet, ...basis }
  const option = definition.values.find(each => each.id === held?.value)
  if (held === undefined || option === undefined)
    return { kind: 'unavailable', missingBasis: ['comparison'], ...basis }
  const widest = option.permitsOperation ? letThrough(input, definition, allowedSet) : undefined
  return {
    kind: 'effective',
    value: widest ?? held.value,
    permitsOperation: option.permitsOperation,
    allowedSet,
    selection: widest === undefined || widest === held.value ? held.selection : 'let-through',
    ...basis,
  }
}
export type PermissionBounds = {
  kind: 'bounded'
  material: PermissionEvaluation
  basis: PermissionEvidence
  allowedSet: string[] | undefined
  prohibited: boolean
  missingBasis: string[]
}

export function permissionBounds(input: unknown): PermissionBounds | PermissionInputFailure {
  const parsed = PermissionEvaluationSchema.safeParse(input)
  if (!parsed.success) return { kind: 'invalid-input', reason: 'structure' }
  const material = parsed.data
  const invalid = validate(material)
  if (invalid) return invalid
  return {
    kind: 'bounded',
    material,
    basis: evidence(material),
    allowedSet: allowedValues(material),
    prohibited: activeProhibition(material),
    missingBasis: missingSources(material),
  }
}

export function evaluatePermission(input: unknown): PermissionEvaluationResult {
  const bounded = permissionBounds(input)
  if (bounded.kind === 'invalid-input') return bounded
  const { material, basis, allowedSet, missingBasis } = bounded
  if (bounded.prohibited)
    return {
      kind: 'denied',
      reason: 'active-prohibition',
      allowedSet: allowedSet ?? null,
      ...basis,
    }
  if (allowedSet?.length === 0)
    return { kind: 'denied', reason: 'empty-bound', allowedSet, ...basis }
  if (missingBasis.length > 0) return { kind: 'unavailable', missingBasis, ...basis }
  if (material.declaration.kind !== 'available' || allowedSet === undefined)
    return { kind: 'unavailable', missingBasis: ['declaration'], ...basis }
  return select(material, material.declaration.definition, allowedSet, basis)
}
