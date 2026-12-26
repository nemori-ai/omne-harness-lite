import { createHash } from 'node:crypto'
import type { AgentExecutionId, LoopCut, LoopCutSource } from '@omne-harness/agent-contract'
import type { BlockId } from '@omne-harness/content-block'
import type { Message } from './identities.ts'

const IN_PARTS =
  'Write long content in several steps: write a long file in parts, one call for each part.'
const WORDS: Readonly<
  Record<LoopCutSource, Readonly<{ stopped: string; afterKept: string; advice: string | null }>>
> = {
  'output-budget': {
    stopped: 'Your previous reply stopped at the output limit of the model before it was complete.',
    afterKept: 'Do not repeat what was kept.',
    advice: IN_PARTS,
  },
  'buffer-budget': {
    stopped: 'Your previous reply stopped at the size limit for one reply before it was complete.',
    afterKept: 'Do not repeat what was kept.',
    advice: IN_PARTS,
  },
  'stream-broken': {
    stopped: 'The connection to the model broke off before your previous reply was complete.',
    afterKept: 'Do not repeat what was kept: go on from there.',
    advice: null,
  },
}

export function truncationReminder(execution: AgentExecutionId, cut: LoopCut): Message {
  const body = createHash('sha256')
    .update(JSON.stringify([execution, cut.call]))
    .digest('hex')
    .slice(0, 40)
  const calls = cut.dropped.flatMap(block => (block.kind === 'tool-call' ? [block.name] : []))
  const { stopped, afterKept, advice } = WORDS[cut.source]
  const [kept, next] = cut.nothingKept
    ? ['Nothing of it was kept.', 'Write the reply again from its start.']
    : ['The complete parts of it were kept.', afterKept]
  const text = [
    stopped,
    kept,
    ...(calls.length === 0
      ? []
      : [`These tool calls arrived only in part and were not run: ${calls.join(', ')}.`]),
    next,
    ...(advice === null ? [] : [advice]),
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
