import type { Message } from '@omne-harness/message'
import type { DurableEvidence } from './identity.ts'
import type { RunTerminal, WorkSnapshot } from './values.ts'
import { encodeEntry } from './entries.ts'
import { digestOf } from './operations.ts'
import type { EncodedEntry } from './judgments.ts'
import type { HistoryEntry } from './faces.ts'

type MessageBlock = Message['blocks'][number]
type CallBlock = Extract<MessageBlock, { kind: 'tool_call' | 'tool_call_unparsed' }>

export function writesCall(block: MessageBlock): block is CallBlock {
  return block.kind === 'tool_call' || block.kind === 'tool_call_unparsed'
}

/** The call a tool message answers: the one its first block marks. */
export function answersCall(message: Message): string | null {
  if (message.role !== 'tool') return null
  const marker = message.blocks[0]
  return marker?.kind === 'tool_result' ? marker.callId : null
}

export function unansweredAfter(open: readonly string[], message: Message): readonly string[] {
  if (message.role === 'assistant') {
    const written = message.blocks
      .filter(writesCall)
      .filter(block => block.visibility.toModel && !open.includes(block.callId))
      .map(block => block.callId)
    return written.length === 0 ? open : [...open, ...written]
  }
  const answered = answersCall(message)
  if (answered === null || !open.includes(answered)) return open
  return open.filter(callId => callId !== answered)
}

export function trackCalls(draft: { unansweredCalls?: readonly string[] }, message: Message): void {
  const open = draft.unansweredCalls ?? []
  const next = unansweredAfter(open, message)
  if (next !== open) draft.unansweredCalls = next
}

export function hasUnansweredCalls(snapshot: { unansweredCalls?: readonly string[] }): boolean {
  return (snapshot.unansweredCalls ?? []).length > 0
}

const REASON: Readonly<Record<RunTerminal['outcome'], string>> = {
  cancelled:
    'the run was cancelled before the call returned. The tool was asked to stop. It may have had effects before it stopped.',
  failed: 'the run failed before the call returned. It may have had effects.',
  completed: 'the run ended before the call returned. It may have had effects.',
  'handed-off': 'the run ended before the call returned. It may have had effects.',
}

function closingMessage(terminal: RunTerminal, callId: string): Message {
  const visibility = { toHuman: true, toModel: true }
  const id = `msg_${digestOf({ run: terminal.run, callId }).slice(0, 40)}_tool`
  return {
    id,
    role: 'tool',
    blocks: [
      {
        kind: 'tool_result',
        id: `${callId}/result`,
        visibility,
        callId,
        outcome: terminal.outcome === 'cancelled' ? 'stopped' : 'failed',
      },
      {
        kind: 'text',
        id: `${callId}/run-ended`,
        visibility,
        text: `No result of this call is in the conversation: ${REASON[terminal.outcome]} Do not assume that the call completed or was approved.`,
      },
    ],
  } as unknown as Message
}

export function closingEntries(
  snapshot: WorkSnapshot,
  terminal: RunTerminal,
  source: DurableEvidence,
  origin: HistoryEntry['origin'],
): EncodedEntry[] {
  return (snapshot.unansweredCalls ?? []).map(callId =>
    encodeEntry(
      {
        kind: 'message.tool',
        message: closingMessage(terminal, callId),
        source,
        admission: null,
        consumption: null,
        participation: null,
      },
      origin,
    ),
  )
}
