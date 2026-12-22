import {
  costLookupOf,
  lateProductsOf,
  type ModelFailure,
  type Termination,
} from '@omne-harness/model-contract'
import type { LateDispatchFact } from '@omne-harness/model-contract/provider'
import { withCache } from '../cache/record.ts'
import { completionOf, malformedFault } from './judge.ts'
import type { CallDocument, DispatchDocument } from './types.ts'
import { invalid } from './value.ts'

/** One more lookup of the cost that missed; the last one ends the lookup with the cost unknown. */
function costMiss(
  dispatch: DispatchDocument,
  fact: Extract<LateDispatchFact, { kind: 'cost-miss' }>,
): ModelFailure | null {
  if (costLookupOf(dispatch.record) !== 'pending')
    return invalid('dispatch', 'no-pending-cost-lookup')
  const misses = (dispatch.record.lookup?.misses ?? 0) + 1
  dispatch.record = { ...dispatch.record, lookup: { misses, exhausted: fact.final } }
  return null
}
/** What the job gave after its call had ended; nothing when the following gave up. The settlement stands. */
function lateProducts(
  dispatch: DispatchDocument,
  fact: Extract<LateDispatchFact, { kind: 'products' }>,
): ModelFailure | null {
  if (lateProductsOf(dispatch.record) !== 'following') return invalid('dispatch', 'no-followed-job')
  const products = structuredClone(fact.products)
  dispatch.record = { ...dispatch.record, late: { products, delivered: false } }
  return null
}
function lateProductsDelivered(dispatch: DispatchDocument): ModelFailure | null {
  const { late } = dispatch.record
  if (late === undefined || lateProductsOf(dispatch.record) !== 'undelivered')
    return invalid('dispatch', 'no-undelivered-products')
  dispatch.record = { ...dispatch.record, late: { ...late, delivered: true } }
  return null
}
function lateTerminal(
  call: CallDocument,
  dispatch: DispatchDocument,
  actual: Termination,
): ModelFailure | null {
  if (malformedFault(actual)) return invalid('termination', 'fault-shape')
  dispatch.record = withCache(call.request, {
    ...dispatch.record,
    terminal: structuredClone(actual),
  })
  if (dispatch.logicalTerminal !== null) return null
  const completion = completionOf(call, dispatch, actual)
  if (completion.kind === 'replay-unknown') return completion.failure
  if (completion.kind === 'formed') dispatch.logicalTerminal = structuredClone(actual)
  return null
}
/** A late fact other than an account, written onto the dispatch it is of. */
export function lateFactOf(
  call: CallDocument,
  dispatch: DispatchDocument,
  fact: Exclude<LateDispatchFact, { kind: 'account' }>,
): ModelFailure | null {
  switch (fact.kind) {
    case 'terminal':
      return lateTerminal(call, dispatch, fact.actual)
    case 'cost-miss':
      return costMiss(dispatch, fact)
    case 'products':
      return lateProducts(dispatch, fact)
    case 'products-delivered':
      return lateProductsDelivered(dispatch)
  }
}
