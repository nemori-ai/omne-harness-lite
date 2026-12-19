import { createHash } from 'node:crypto'
import type { AgentExecutionId, LoopCut } from '@omne-harness/agent-contract'
import type { BlockId } from '@omne-harness/content-block'
import type { Message } from './identities.ts'

const STOPPED: Readonly<Record<LoopCut['source'], string>> = {
  'output-budget': 'Your previous reply stopped at the output limit of the model',
  'buffer-budget': 'Your previous reply stopped at the size limit for one reply',
}

export function truncationReminder(execution: AgentExecutionId, cut: LoopCut): Message {
  const body = createHash('sha256')
    .update(JSON.stringify([execution, cut.call]))
    .digest('hex')
    .slice(0, 40)
  const calls = cut.dropped.flatMap(block => (block.kind === 'tool-call' ? [block.name] : []))
  const text = [
    `${STOPPED[cut.source]} before it was complete. The complete parts of it were kept.`,
    ...(calls.length === 0
      ? []
      : [`These tool calls arrived only in part and were not run: ${calls.join(', ')}.`]),
    'Do not repeat what was kept. Write long content in several steps: write a long file in parts, one call for each part.',
  ].join(' ')
  return {
    id: `msg_${body}_truncated` as Message['id'],
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${body}_truncated` as BlockId,
        visibility: { toHuman: true, toModel: true },
        text,
      },
    ],
  }
}
