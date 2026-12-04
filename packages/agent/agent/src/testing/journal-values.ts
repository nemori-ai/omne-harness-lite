import {
  decodeExecutionAttachmentId,
  decodeExecutionRevision,
  decodeInputBatchId,
  type AgentOperationId,
  type DurableEvidence,
  type ExecutionAttachmentId,
  type ExecutionRevision,
  type Failure,
  type InputBatchId,
} from '@omne-harness/agent-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { canonical } from '../canonical.ts'

export const JOURNAL_OWNER = 'memory-agent-journal'

export const conflict = (operation: AgentOperationId): Extract<Failure, { kind: 'conflict' }> => ({
  kind: 'conflict',
  operation,
})
export const invalid = (field: string, reason: string): Failure => ({
  kind: 'invalid',
  field,
  reason,
})

export function copy<T>(value: T): T {
  return structuredClone(value)
}

export function sameValue(left: unknown, right: unknown): boolean {
  return canonical(left) === canonical(right)
}

export function semanticKey(method: string, input: object): string {
  const rest = Object.fromEntries(
    Object.entries(input).filter(([key]) => key !== 'principal' && key !== 'tenant'),
  )
  return `${method}:${canonical(rest)}`
}

function minted<T>(decoded: Outcome<T, unknown>, text: string): T {
  if ('failure' in decoded) throw new Error(`memory Journal minted an invalid identity: ${text}`)
  return decoded.ok
}

export function sameEvidence(left: DurableEvidence | null, right: DurableEvidence | null): boolean {
  if (left === null || right === null) return left === right
  return (
    left.owner === right.owner &&
    left.record === right.record &&
    left.revision === right.revision &&
    left.digest === right.digest
  )
}

export function revisionOf(value: number): ExecutionRevision {
  const text = String(value)
  return minted(decodeExecutionRevision(text), text)
}

export function attachmentIdOf(execution: string, ordinal: number): ExecutionAttachmentId {
  const text = `${execution}/attachment/${ordinal}`
  return minted(decodeExecutionAttachmentId(text), text)
}

export function batchIdOf(execution: string, from: number, to: number): InputBatchId {
  const text = `${execution}/batch/${from}-${to}`
  return minted(decodeInputBatchId(text), text)
}

export function journalEvidence(record: string, revision: number): DurableEvidence {
  return {
    owner: JOURNAL_OWNER,
    record,
    revision: String(revision),
    digest: `memory:${record}@${revision}`,
  }
}

export function sequenceOf(text: string | null): number | undefined {
  if (text === null) return 0
  if (!/^(0|[1-9]\d*)$/u.test(text)) return undefined
  const value = Number(text)
  return Number.isSafeInteger(value) ? value : undefined
}

export function frozenSet<T>(values: Iterable<T>): ReadonlySet<T> {
  const inner = new Set(values)
  const view: ReadonlySet<T> = {
    get size() {
      return inner.size
    },
    has: value => inner.has(value),
    forEach(callback, thisArg?: unknown) {
      inner.forEach(value => callback.call(thisArg, value, value, view))
    },
    entries: () => inner.entries(),
    keys: () => inner.keys(),
    values: () => inner.values(),
    [Symbol.iterator]: () => inner.values(),
  }
  return Object.freeze(view)
}
