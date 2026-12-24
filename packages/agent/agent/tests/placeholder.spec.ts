import type { Action, AgentExecutionId } from '@omne-harness/agent-contract'
import type { BackgroundSource, ToolCallLabel, ToolOperationId } from '@omne-harness/tool-contract'
import { describe, expect, it } from 'vitest'
import { placeholderCandidate } from '../src/tool-messages.ts'

const ACTION = {
  id: 'act-1',
  original: { callId: 'call-1' },
  judgment: { kind: 'none' },
} as unknown as Action
const LABEL: ToolCallLabel = {
  intent: 'ask another model',
  tool: 'Models',
  command: 'chat',
  preview: 'Which index fits?',
}
const operation = 'top_move' as ToolOperationId

function said(source: BackgroundSource, label: ToolCallLabel = LABEL): string {
  const message = placeholderCandidate('exe-1' as AgentExecutionId, ACTION, { source, label })
  const texts = message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : []))
  expect(texts).toHaveLength(1)
  return texts[0] ?? ''
}

const STILL =
  'It is the same call, still running; nothing was sent again, and this message is not its result.'
const NEXT =
  'Its outcome will arrive as a system reminder that names this background call, and wakes you if your turn has ended. Go on with other work, or end your turn when there is none: you need not check on it. Do not make the same call again.'

const REASONS: readonly (readonly [BackgroundSource, string])[] = [
  [
    { kind: 'launched', by: 'request' },
    'This call started in the background, as you asked with run_in_background. It is still running, and this message is not its result.',
  ],
  [
    { kind: 'launched', by: 'command' },
    'This call started in the background, as this command always does. It is still running, and this message is not its result.',
  ],
  [
    { kind: 'threshold', afterMs: 60_000 },
    `This call moved to the background: it had waited 60 seconds in the foreground, the limit set for Models. ${STILL}`,
  ],
  [
    { kind: 'foreground-limit', afterMs: 1_000 },
    `This call moved to the background: it reached 1 second in the foreground, the most Models allows a call. ${STILL}`,
  ],
  [
    { kind: 'control', operation, by: 'person' },
    `This call moved to the background: the user moved it there. ${STILL}`,
  ],
  [
    { kind: 'control', operation, by: 'new-input' },
    `This call moved to the background: a new message came in before it ended. ${STILL}`,
  ],
]

describe('what the agent reads in place of the result of a call in the background', () => {
  it.each(REASONS)('for %j says why, and how the outcome comes', (source, why) => {
    expect(said(source)).toBe(`${why}\n${NEXT}`)
  })

  it.each(REASONS)('for %j repeats what the tool says of the way the call goes', (source, why) => {
    const note = 'Models chat asks openai/gpt-6.2-sol with a normal request.'
    expect(said(source, { ...LABEL, note })).toBe(`${why}\n${note}\n${NEXT}`)
  })

  it('names neither the intent, the command nor the arguments of the call', () => {
    for (const [source] of REASONS)
      for (const word of [LABEL.intent, LABEL.preview, 'top_move', 'chat'])
        expect(said(source)).not.toContain(word)
  })
})
