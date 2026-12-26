import {
  decodeDispatchId,
  type DispatchId,
  type DispatchProgress,
  type DurableEvidence,
  type ModelOperationId,
  type RetryDecision,
  type RetryPosition,
  type Supplier,
} from '@omne-harness/model-contract'
import { messagesWitness, type FixedRequestHead } from '@omne-harness/model-contract/provider'
import type { MessageId } from '@omne-harness/message'
import { sameAdoption } from '../adoption.ts'
import { NO_INSTANTS } from './instants.ts'
import type { CallDocument, DispatchDocument } from './types.ts'

const NO_MESSAGES = messagesWitness([])

const SENDS = 2

export const allowedSends = (call: CallDocument): number => call.state.attempts?.allowed ?? SENDS

export function initialAttempts(
  request: Pick<FixedRequestHead, 'fallback' | 'suppliers'>,
  sends: number = SENDS,
): DispatchProgress {
  const allowed = request.fallback ? request.suppliers.length : sends
  return { allowed, made: 0, last: null, notBefore: null }
}
function progress(call: CallDocument, change: Partial<DispatchProgress>): void {
  if (call.state.attempts === undefined) return
  call.state = { ...call.state, attempts: { ...call.state.attempts, ...change } }
}
export function unacceptedOf(
  call: CallDocument,
  supplier: Supplier,
  keepAlive?: true,
): readonly MessageId[] {
  const { request } = call
  if (request?.kind !== 'llm') return []
  const same = (other: Supplier) => sameAdoption(other.adoption, supplier.adoption)
  const before = call.dispatches.findLast(
    d => d.record.keepAlive !== true && same(d.record.supplier),
  )
  const basis = request.chain?.basis
  const inherited =
    before !== undefined
      ? [
          ...(before.record.unaccepted ?? []),
          ...(keepAlive ? [] : (before.record.notAccepted ?? [])),
        ]
      : basis?.kind === 'known' && sameAdoption(basis.supplier, supplier.adoption)
        ? (basis.unaccepted ?? [])
        : []
  return [...new Set(inherited)]
}
/** The size a dispatch is held to: what the policy just said, else what its call, or the chain before it, was held to.
 *  A compaction starts the history anew, so it starts from the configured limit again. */
export function heldTo(call: CallDocument, supplier: Supplier): string | undefined {
  if (call.retry?.kind === 'resend-smaller') return call.retry.requestBytes
  const before = call.dispatches.findLast(d =>
    sameAdoption(d.record.supplier.adoption, supplier.adoption),
  )
  if (before !== undefined) return before.record.requestBytes
  const chain = call.request?.kind === 'llm' ? call.request.chain : undefined
  const basis = chain?.basis
  return basis?.kind === 'known' &&
    chain?.change !== 'compaction' &&
    sameAdoption(basis.supplier, supplier.adoption)
    ? basis.requestBytes
    : undefined
}

export const freshDispatch = (call: CallDocument, dispatch: DispatchId): boolean =>
  'ok' in decodeDispatchId(dispatch) &&
  !call.dispatches.some(({ record }) => record.dispatch === dispatch)

export type DispatchPlan = Readonly<{
  dispatch: DispatchId
  supplier: Supplier
  operation: ModelOperationId
  batch?: true
}>

/** Whether a dispatch takes one of the places the retry policy counts. */
export const countsAsTry = (
  record: Readonly<{ replayResend?: true; sizeResend?: true; batch?: true }>,
): boolean => record.replayResend !== true && record.sizeResend !== true && record.batch !== true

/** The next dispatch of the call starts: its record, a cleared retry record, the running state. A keep-alive leaves the call as it stands. */
export function beginDispatch(
  call: CallDocument,
  input: DispatchPlan,
  prepared: string | null,
  keepAlive?: true,
): void {
  const unaccepted = unacceptedOf(call, input.supplier, keepAlive)
  const replayResend = keepAlive !== true && call.retry?.kind === 'resend-unaccepted'
  const requestBytes = heldTo(call, input.supplier)
  const sizeResend = keepAlive !== true && call.retry?.kind === 'resend-smaller'
  const { request } = call
  call.dispatches.push({
    record: {
      dispatch: input.dispatch,
      supplier: structuredClone(input.supplier),
      intent: input.operation,
      send: 'prepared',
      firstContent: 'none-proven',
      terminal: null,
      account: null,
      materialization: null,
      messages: request?.kind === 'llm' ? request.witness : NO_MESSAGES,
      ...(unaccepted.length === 0 ? {} : { unaccepted }),
      ...(replayResend ? { replayResend: true as const } : {}),
      ...(requestBytes === undefined ? {} : { requestBytes }),
      ...(sizeResend ? { sizeResend: true as const } : {}),
      ...(keepAlive === undefined ? {} : { keepAlive }),
      ...(input.batch === undefined ? {} : { batch: input.batch }),
      instants: { ...NO_INSTANTS, prepared },
      connectRetries: [],
    },
    logicalTerminal: null,
    windows: new Map(),
    events: new Map(),
    assembly: null,
    blocks: [],
    nextSeq: new Map(),
    trims: new Map(),
    hadContent: new Set(),
    diagnostics: [],
  })
  if (keepAlive === true) return
  beginAttempt(call)
  call.state = {
    ...call.state,
    phase: 'running',
    dispatch: input.dispatch,
    firstContent: 'none-proven',
  }
}
export function beginAttempt(call: CallDocument): void {
  call.retry = null
  call.retryPosition = null
  call.retrySource = null
  progress(call, { made: call.dispatches.length, notBefore: null })
}
export function positionRetry(
  call: CallDocument,
  dispatch: DispatchDocument,
  position: RetryPosition,
): void {
  call.retryPosition = position
  call.retry = null
  const terminal = dispatch.logicalTerminal
  if (terminal?.kind === 'failed') progress(call, { last: structuredClone(terminal.fault) })
}
export function recordRetryDecision(
  call: CallDocument,
  decision: RetryDecision,
  source: DurableEvidence,
): void {
  call.retry = structuredClone(decision)
  call.retrySource = structuredClone(source)
  progress(call, { notBefore: decision.kind === 'retry' ? decision.notBefore : null })
}
