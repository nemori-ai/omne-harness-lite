import type * as M from '@omne-harness/model-contract'
import type { Access } from './refs.js'
import type { AssemblyFailure, AssemblyUnknown, SelectedModel } from './values.js'
import { assembledContent } from '@omne-harness/model-contract'
import { isJudgedModelMessage } from '@omne-harness/model-contract/provider'
import { canonical } from './internal.js'

export type MeasureContext<P> = Readonly<{
  access: Access<P>
  preparation: M.ModelPreparationResources<P>
}>
export type MeasurementFailure = AssemblyFailure | AssemblyUnknown
type Failure = MeasurementFailure

type ModelRefusal = Extract<AssemblyFailure, { reason: 'refused-by-model' }>
const refusedByModel = (
  model: ModelRefusal['model'],
  owner: 'preparation' | 'meter',
): ModelRefusal => ({
  kind: 'invalid',
  field: `${owner}.${model.field}`,
  reason: 'refused-by-model',
  model,
})

export function leaseFailure(failure: M.ModelFailure): Failure {
  switch (failure.kind) {
    case 'denied':
      return {
        kind: 'denied',
        action: 'assemble',
        diagnostic: `Model preparation refused ${failure.action}`,
      }
    case 'invalid':
      return refusedByModel(failure, 'preparation')
    case 'commit-unknown':
      return { kind: 'unknown', source: 'read', diagnostic: 'Model preparation outcome unknown' }
    default:
      return { kind: 'unavailable', owner: 'preparation', diagnostic: canonical(failure) }
  }
}
function supplierFailure(failure: M.TransportFailure, owner: 'preparation' | 'meter'): Failure {
  switch (failure.kind) {
    case 'denied':
      return {
        kind: 'denied',
        action: 'assemble',
        diagnostic: `Model ${owner} refused ${failure.action}`,
      }
    case 'invalid':
    case 'unsupported':
      return refusedByModel(failure, owner)
    case 'unavailable':
      return { kind: 'unavailable', owner, diagnostic: canonical(failure) }
  }
}
function sameSupplier(left: M.Supplier, right: M.ProfileSupplier): boolean {
  return (
    canonical(left.adoption) === canonical(right.adoption) &&
    left.provider === right.provider &&
    left.model === right.model
  )
}

function frozenTree<T>(value: T): T {
  if (typeof value !== 'object' || value === null || isJudgedModelMessage(value)) return value
  for (const child of Object.values(value)) frozenTree(child)
  Object.freeze(value)
  return value
}

/** `unfinished`: measured only; no request is made of the input as it ends. */
export type MeasuredAs = 'request' | 'unfinished'
export async function measureCandidate<P>(
  context: MeasureContext<P>,
  selection: SelectedModel,
  lineage: M.PreparationLineage,
  assembled: M.AssembledModelInput,
  how: MeasuredAs = 'request',
): Promise<M.RequestBudget | Failure> {
  const snapshot = {
    ...structuredClone({ profile: selection.profile, lineage }),
    assembled: frozenTree(assembled),
  }
  const profile = snapshot.profile
  const acquired = await context.preparation.acquire({
    ...context.access,
    profile,
    lineage: snapshot.lineage,
  })
  if ('failure' in acquired) return leaseFailure(acquired.failure)
  const lease = acquired.ok
  let outcome: M.RequestBudget | Failure | undefined
  try {
    outcome = await measureWithLease(lease, profile, snapshot.assembled, how)
  } finally {
    const released = await lease.release()
    if (released.failure !== undefined && outcome !== undefined && !isFailure(outcome))
      outcome = {
        kind: 'unavailable',
        owner: 'preparation',
        diagnostic: `Model preparation lease was not given back: ${released.failure.diagnostic}`,
      }
  }
  return outcome
}
function isFailure(value: M.RequestBudget | Failure): value is Failure {
  return value.kind !== 'complete' && value.kind !== 'deferred-media'
}
export async function measureWithLease(
  lease: M.ModelPreparationLease,
  profile: M.ModelProfile<'llm'>,
  assembled: M.AssembledModelInput,
  how: MeasuredAs = 'request',
): Promise<M.RequestBudget | Failure> {
  const definition = profile.definition
  const ends = how === 'unfinished' ? { unfinished: true as const } : {}
  const reports: M.RequestBudget[] = []
  for (const binding of lease.bindings) {
    const supplier = definition.suppliers.find(s => sameSupplier(binding.supplier, s))
    if (supplier === undefined)
      return {
        kind: 'unavailable',
        owner: 'preparation',
        diagnostic: 'Lease supplier is not in the profile',
      }
    const plan = binding.rules.plan({ profile, supplier: binding.supplier, assembled, ...ends })
    if ('failure' in plan) return supplierFailure(plan.failure, 'preparation')
    const result = await binding.meter.measure({
      profile: profile.adoption,
      supplier,
      context: definition.context,
      limits: definition.limits,
      assembled: assembledContent(assembled),
      parameters: plan.ok.parameters,
      representation: plan.ok.representation,
    })
    if ('failure' in result) return supplierFailure(result.failure, 'meter')
    reports.push(result.ok)
  }
  return mergeReports(reports)
}

function mergeReports(reports: readonly M.RequestBudget[]): M.RequestBudget | Failure {
  const first = reports[0]
  if (first === undefined)
    return { kind: 'invalid', field: 'profile.suppliers', reason: 'missing-input' }
  const unique = <T>(items: readonly T[]): T[] => {
    const seen = new Set<string>()
    return items.filter(item => {
      const key = canonical(item)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  const counting = unique(reports.flatMap(r => r.counting))
  const base = {
    inputDigest: first.inputDigest,
    checks: reports.flatMap(r => r.checks),
    counting: [first.counting[0], ...counting.slice(1)] as M.RequestBudget['counting'],
    ...(first.calibration === undefined ? {} : { calibration: first.calibration }),
    ...(first.continued === undefined ? {} : { continued: first.continued }),
  }
  const references = unique(reports.flatMap(r => (r.kind === 'deferred-media' ? r.references : [])))
  const [head, ...rest] = references
  return head === undefined
    ? { ...base, kind: 'complete' }
    : { ...base, kind: 'deferred-media', references: [head, ...rest] }
}
