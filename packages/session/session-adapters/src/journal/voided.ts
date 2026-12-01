import { type FactOf } from './facts.ts'
import type { ExecutionView } from './view.ts'

type Voided = FactOf<'intent.voided'>
type Closing = Pick<ExecutionView, 'voided' | 'requests' | 'adopted'>

export function foldVoided(view: Closing, fact: Voided, pub: number, ord: number): Closing {
  const voided = [...view.voided, { ...fact, pub, ord }]
  if (fact.intent === 'tool') return { voided, requests: view.requests, adopted: view.adopted }
  const requests = view.requests.map(item =>
    item.step === fact.step && item.attempt === fact.attempt
      ? { ...item, voided: { cause: fact.cause, basis: fact.basis } }
      : item,
  )
  return { voided, requests, adopted: requests.findLast(item => item.voided === null) ?? null }
}
