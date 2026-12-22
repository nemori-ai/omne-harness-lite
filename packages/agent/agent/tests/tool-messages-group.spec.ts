import type { Action, AgentExecutionId } from '@omne-harness/agent-contract'
import { describe, expect, it } from 'vitest'
import { toolResultCandidate } from '../src/tool-messages.ts'

const action = {
  id: 'act_1',
  original: { callId: 'call_1' },
  judgment: { kind: 'allowed' },
} as unknown as Action

describe('toolResultCandidate group marker', () => {
  it('writes group on the tool_result marker only when the delivery carries one', () => {
    const content = [
      {
        kind: 'text' as const,
        id: 't1' as never,
        visibility: { toHuman: true, toModel: true },
        text: 'done',
      },
    ]
    const grouped = toolResultCandidate('exec_1' as AgentExecutionId, action, {
      content,
      terminal: { kind: 'completed' },
      group: 'browser:read:1.1:text:page',
    })
    expect(grouped.blocks[0]).toEqual({
      kind: 'tool_result',
      id: 'act_1/result',
      visibility: { toHuman: true, toModel: true },
      callId: 'call_1',
      group: 'browser:read:1.1:text:page',
    })
    const plain = toolResultCandidate('exec_1' as AgentExecutionId, action, {
      content,
      terminal: { kind: 'completed' },
    })
    expect(Object.hasOwn(plain.blocks[0], 'group')).toBe(false)
  })
})
