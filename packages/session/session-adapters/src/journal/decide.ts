import type { AgentOperationId } from '@omne-harness/agent-contract'
import {
  REVIVABLE_EXCLUSIONS,
  BATCH_MAX_FACTS,
  factKey,
  refOf,
  type Batch,
  type BatchEnvelope,
  type FactBody,
  type ResultKey,
} from './facts.ts'
import { type ExecutionView } from './view.ts'

export type BlobStore = ReadonlyMap<string, unknown>

export type Blob = readonly [digest: string, value: unknown]

export const blobOf = (value: unknown): Blob => [refOf(value).digest, value]

export type BatchRefusal =
  | Readonly<{ kind: 'repeated'; key: string }>
  | Readonly<{ kind: 'too-many'; facts: number; limit: number }>
  | Readonly<{ kind: 'excluded'; operation: AgentOperationId }>
  | Readonly<{ kind: 'incomplete'; reason: 'open-without-attachment' }>

export function batchOf(
  view: ExecutionView,
  envelope: BatchEnvelope,
  facts: readonly FactBody[],
  known: (view: ExecutionView, key: string) => boolean = keyKnown,
): Batch | BatchRefusal {
  const exclusion = view.excluded.get(envelope.op)
  if (exclusion !== undefined && !REVIVABLE_EXCLUSIONS.has(exclusion.reason))
    return { kind: 'excluded', operation: envelope.op }
  if (facts.length > BATCH_MAX_FACTS)
    return { kind: 'too-many', facts: facts.length, limit: BATCH_MAX_FACTS }
  if (
    facts.some(fact => fact.kind === 'exec.opened') &&
    !facts.some(fact => fact.kind === 'exec.attached')
  )
    return { kind: 'incomplete', reason: 'open-without-attachment' }
  const keys = new Set<string>()
  for (const fact of facts) {
    const key = factKey(fact)
    if (keys.has(key) || known(view, key)) return { kind: 'repeated', key }
    keys.add(key)
  }
  return { execution: view.execution, envelope, facts }
}

function keyKnown(view: ExecutionView, key: string): boolean {
  const [kind, ...rest] = key.split('/')
  const name = rest.join('/')
  switch (kind) {
    case 'exec':
      return view.opened !== null
    case 'attach':
      return view.attachments.some(item => item.authority.executionAttachment === name)
    case 'input':
      return view.inputs.some(item => item.input === name)
    case 'step':
      return view.steps.some(item => `${item.step}#${item.batch.id}` === name)
    case 'call':
      return view.intents.has(name as never)
    case 'received':
      return (view.results.get(name as ResultKey)?.received ?? null) !== null
    case 'reply':
      return view.admissions.some(item => String(item.sequence) === name)
    case 'candidate':
      return view.finish.candidates.some(item => item.candidate === name)
    case 'ended':
      return view.finish.ended !== null
    case 'ack':
      return view.acknowledged >= Number(name)
    case 'excluded':
      return view.excluded.has(name as never)
    case 'fence':
      return view.fences.some(item => item.operation === name)
    default:
      return false
  }
}
