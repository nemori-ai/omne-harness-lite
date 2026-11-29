import type { ContentBlock } from '@omne-harness/content-block'
import type { Message } from '@omne-harness/message'
import {
  decodeAgentOperationId,
  type CallerCommit,
  type HandoffOutcome,
  type LoopJournalCommit,
  type LoopRecordRead,
  type MessageSource,
  type PendingHandoff,
} from '@omne-harness/agent-contract'
import { canonical } from '../canonical.ts'
import { stepOf } from '../loop/identities.ts'
import type { LoopDrive, Step } from './drive.ts'
import { minted } from './requests.ts'

// A message the execution writes goes through message admission: its handoff is prepared in a commit of its own, the
// provider judges it, and the commit that writes it applies the outcome. A rejected candidate does not enter history.

export type MessageAt = Readonly<{
  call: number
  slot: string
  source: Exclude<MessageSource, { kind: 'external-input' }>
}>

/** What the commit that writes the message carries: the message under its admission, or only the rejection. */
export type Said = Readonly<{
  /** Why message admission rejected the candidate; null when it was admitted. */
  rejected: string | null
  parts: Pick<LoopJournalCommit<unknown>, 'events' | 'caller' | 'handoff' | 'replyAdmission'>
}>

export const isSaid = (value: Step | Said): value is Said =>
  typeof value === 'object' && 'parts' in value

export class MessageSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async say(read: LoopRecordRead, at: MessageAt, candidate: Message): Promise<Step | Said> {
    const { host } = this
    const operation = `loop-${at.call}-message-${at.slot}`
    const reference = {
      kind: 'execution' as const,
      execution: host.execution,
      operation: minted(decodeAgentOperationId(operation), operation),
    }
    const pending = read.handoff
    if (pending === null) return this.prepare(read, at, reference, candidate)
    if (canonical(pending.reference) !== canonical(reference))
      throw new TypeError(
        `call ${at.call} writes ${at.slot} while ${pending.reference.operation} is open`,
      )
    const judged = await host.deps.handoff.prepare({
      ...host.access,
      kind: 'execution',
      request: pending,
      advance: host.authority,
    })
    if ('failure' in judged) return host.unless(judged.failure)
    return said(judged.ok, pending)
  }

  private prepare(
    read: LoopRecordRead,
    at: MessageAt,
    reference: PendingHandoff['reference'],
    candidate: Message,
  ): Promise<Step> {
    const request: PendingHandoff = {
      kind: 'execution',
      reference,
      predecessor: read.revision,
      position: { step: stepOf(at.call), node: 'loop', slot: at.slot },
      source: at.source,
      candidate,
      originalAdvance: this.host.authority,
      predecessorHandoff: null,
    }
    return this.host.commit(read, at.call, `prepare-${at.slot}`, {
      handoff: { kind: 'prepare', request },
    })
  }
}

function said(outcome: HandoffOutcome, request: PendingHandoff): Said {
  const { decision } = outcome
  const { source } = request
  const reply =
    source.kind === 'model-reply'
      ? {
          replyAdmission: {
            step: source.step,
            action: source.action,
            call: source.call,
            resultVersion: source.result.version,
            decision: decision.kind === 'prepared' ? ('admitted' as const) : ('rejected' as const),
            source: decision.kind === 'prepared' ? decision.admission : decision.evidence,
          },
        }
      : {}
  const handoff = { kind: 'resolve' as const, outcome }
  if (decision.kind === 'rejected')
    return {
      rejected: decision.reason,
      parts: { events: [], caller: { kind: 'none' }, handoff, ...reply },
    }
  const { message, admission } = decision
  const caller: CallerCommit =
    source.kind === 'context-transition'
      ? { kind: 'context-transition', value: source.transition, admission }
      : { kind: 'message', message, source: outcome.record, admission }
  return {
    rejected: null,
    parts: { events: [{ kind: 'message', message, source: admission }], caller, handoff, ...reply },
  }
}
