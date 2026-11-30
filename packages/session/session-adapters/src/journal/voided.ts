import type { AgentCheckpoint, AgentEventBody, VoidedIntent } from '@omne-harness/agent-contract'
import { voidedEvent, type FactOf } from './facts.ts'
import type { ExecutionView } from './view.ts'

type Voided = FactOf<'intent.voided'>
type Closing = Pick<ExecutionView, 'voided' | 'requests' | 'adopted'>

/** The facts of the intents a checkpoint voided, and the events they project, in their order. */
export function voidedFacts(
  view: Pick<ExecutionView, 'requests' | 'intents'>,
  added: readonly VoidedIntent[],
): Readonly<{ facts: Voided[]; events: AgentEventBody[] }> | null {
  const facts: Voided[] = []
  for (const item of added) {
    const basis = structuredClone(item.basis)
    const consumption = view.intents.get(item.action)?.pending.consumption
    if (consumption === undefined) return null
    const closed = { kind: 'intent.voided' as const, step: item.step, consumption, basis }
    if (item.kind === 'tool') {
      facts.push({ ...closed, intent: 'tool', action: item.action, cause: item.cause })
      continue
    }
    const request = view.requests.findLast(request => request.reference === item.reference)
    if (request === undefined) return null
    const { step, attempt } = request
    facts.push({
      ...closed,
      intent: 'model',
      step,
      attempt,
      action: item.action,
      reference: item.reference,
      cause: item.cause,
    })
  }
  return { facts, events: facts.map(voidedEvent) }
}

export function modelAttempt(checkpoint: Pick<AgentCheckpoint, 'step' | 'voided'>): number {
  const { step, voided } = checkpoint
  return voided.filter(item => item.kind === 'model' && item.step === step).length
}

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
