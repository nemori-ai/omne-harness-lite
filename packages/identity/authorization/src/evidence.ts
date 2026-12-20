import { createHash } from 'node:crypto'
import { canonicalRecordText } from '@omne-harness/canonical-json/record'
import type { DurableEvidence } from '@omne-harness/exchange-refs'

export type { DurableEvidence } from '@omne-harness/exchange-refs'

export type DecisionEvidence = DurableEvidence & Readonly<{ owner: 'authorization' }>

export function canonicalText(value: unknown): string {
  return canonicalRecordText(value)
}

export function digestOf(value: unknown): string {
  return createHash('sha256').update(canonicalText(value)).digest('hex')
}

export type EffectiveArguments = Readonly<{ digest: string }>

export function effectiveArgumentsOf(value: unknown): EffectiveArguments {
  return Object.freeze({ digest: digestOf(value) })
}

export function noArguments(): EffectiveArguments {
  return effectiveArgumentsOf(null)
}

export function decisionEvidence(
  record: string,
  revision: string,
  content: unknown,
): DecisionEvidence {
  return Object.freeze({ owner: 'authorization', record, revision, digest: digestOf(content) })
}
