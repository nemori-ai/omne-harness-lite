import type { ContentBlock } from '@omne-harness/content-block'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolFailure, ToolRenderedResult, ToolTerminal } from '@omne-harness/tool-contract'
import {
  tellsOfChange,
  type ToolFinalEnvelope,
  type ToolPlannedFinal,
} from '@omne-harness/tool-contract/provider'
import { encodeToolCanonical } from './canonical-codec.ts'
import type { StoredFactBatch } from './fact-values.ts'
import { LEDGER_REJECTED_DIAGNOSTIC } from './ledger-start.ts'

type Failed = Extract<ToolTerminal, { kind: 'failed' }>
type StoredEvent = StoredFactBatch['events'][number]
export type FailureText<B extends ContentBlock> = (
  terminal: Failed,
) => Outcome<ToolRenderedResult<B>, ToolFailure>

/** The reason of a rejection the store will give again; null for a failure that may pass. */
export function rejectedReason(failure: ToolFailure): string | null {
  return failure.kind === 'invalid' && failure.field === 'storage' ? failure.reason : null
}

/** What the ledger keeps of a final the store rejects: the call failed on its result, with the effect it reported, and it may have changed files. */
export function rejectedFinal<B extends ContentBlock>(
  { effect, result: { fileTouches } }: Pick<ToolPlannedFinal, 'effect' | 'result'>,
  reason: string,
  text: FailureText<B>,
): Outcome<ToolFinalEnvelope<B>, ToolFailure> {
  const diagnostic = `${LEDGER_REJECTED_DIAGNOSTIC}${reason}`
  const terminal = { kind: 'failed', cause: 'result', diagnostic } as const
  const told = text(terminal)
  if ('failure' in told) return told
  const result = tellsOfChange(fileTouches)
    ? { ...told.ok, fileTouches: { instances: [], isWhole: false } }
    : told.ok
  return succeed({ kind: 'final', terminal, effect, result })
}

function keptEvent(
  event: StoredEvent,
  reason: string,
  text: FailureText<ContentBlock>,
): Outcome<StoredEvent, ToolFailure> {
  const { fact } = event
  if (fact.kind === 'process') return succeed({ ...event, fact: { ...fact, blocks: [] } })
  if (fact.kind !== 'final') return succeed(event)
  const final = rejectedFinal(fact, reason, text)
  if ('failure' in final) return final
  const encoded = encodeToolCanonical(final.ok)
  if ('failure' in encoded) return encoded
  return succeed({
    ...event,
    fact: { ...final.ok, payload: { kind: 'pending' } },
    kept: encoded.ok.fingerprint,
  })
}

/** A batch the store rejects for good, without the content that made it so. Its identities stay those the source sent, so the source is recognised when it sends the batch again. */
function keptBatch(
  batch: StoredFactBatch,
  reason: string,
  text: FailureText<ContentBlock>,
): Outcome<StoredFactBatch, ToolFailure> {
  const events: StoredEvent[] = []
  for (const event of batch.events) {
    const kept = keptEvent(event, reason, text)
    if ('failure' in kept) return kept
    events.push(kept.ok)
  }
  return succeed({ ...batch, events })
}

/** Receives a batch, and once the store rejected it for good, what the ledger keeps of it. */
export async function receiveOrKeep<T>(
  batch: StoredFactBatch,
  text: FailureText<ContentBlock>,
  receive: (batch: StoredFactBatch) => Promise<Outcome<T, ToolFailure>>,
): Promise<Outcome<T, ToolFailure>> {
  const received = await receive(batch)
  const reason = 'failure' in received ? rejectedReason(received.failure) : null
  if (reason === null) return received
  const kept = keptBatch(batch, reason, text)
  return 'failure' in kept ? kept : receive(kept.ok)
}
