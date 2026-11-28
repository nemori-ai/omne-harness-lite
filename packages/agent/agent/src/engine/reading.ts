import type { ContentBlock } from '@omne-harness/content-block'
import type { Message } from '@omne-harness/message'
import type { ToolDelivery } from '@omne-harness/tool-contract'
import type {
  LoopCall,
  LoopData,
  LoopEffectTarget,
  LoopFailure,
  LoopFinishTarget,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'

// What the engine reads off results and records: answers for the decider, whether an end is asked, what ends the execution.

export const isAskedEnd = (call: LoopCall): boolean =>
  call.kind === 'issued' &&
  !call.fed &&
  call.target.kind === 'finish' &&
  call.target.outcome.kind === 'complete'

export const textOf = (message: Message): string =>
  message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n')

export function toolAnswer(
  delivery: Extract<ToolDelivery<ContentBlock>, { kind: 'result' }>,
): LoopData {
  const text = delivery.value.content
    .flatMap(block => (block.kind === 'text' ? [block.text] : []))
    .join('\n')
  const { data } = delivery.value
  return {
    ok: delivery.terminal.kind === 'completed',
    text: delivery.terminal.kind === 'failed' ? `${text}\n${delivery.terminal.diagnostic}` : text,
    data: data.kind === 'json' ? (data.value as LoopData) : null,
  }
}

export const sameTarget = (
  left: LoopEffectTarget | LoopFinishTarget,
  right: LoopEffectTarget,
): boolean => JSON.stringify(left) === JSON.stringify(right)

// A stop ends the execution; an injected reminder is not delivered by this engine yet, so it ends it too, saying so.
export function asideOf(
  entries: readonly LoopRecordEntry[],
): Readonly<{ category: LoopFailure['category']; reason: string }> | null {
  for (const entry of entries) {
    if (entry.kind !== 'agent-member') continue
    const output = (
      entry.conclusion as Readonly<{ output?: Readonly<{ kind?: unknown; reason?: unknown }> }>
    ).output
    if (output?.kind === 'stop')
      return {
        category: 'exception',
        reason: `${entry.point}: an extension stopped the execution: ${String(output.reason ?? 'no reason')}`,
      }
    if (output?.kind === 'inject')
      return {
        category: 'rejected',
        reason: `${entry.point}: an extension injects a reminder, which this engine does not deliver yet`,
      }
  }
  return null
}
