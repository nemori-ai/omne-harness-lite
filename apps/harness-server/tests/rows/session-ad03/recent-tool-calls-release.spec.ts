// @module-tag slow
import { describe, expect, it } from 'vitest'
import { blockIn } from '../../support/reminder-blocks.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ScriptedToolCall,
} from '../../support/release-tree.ts'

describe('session.recent-tool-calls on the release tree', () => {
  it(
    'publishes empty calls initially, emits a change block after a tool settles, and emits nothing extra on a turn with no new tool call',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const bodies: string[] = []
      const shellCall: ScriptedToolCall = {
        id: 'call_echo_alpha',
        tool: 'Shell',
        arguments: JSON.stringify({
          command: 'execute',
          intent: 'verify recent tool call block',
          params: { script: 'echo alpha' },
        }),
      }
      const script = toolCallsByRequest(body => {
        bodies.push(body)
        return bodies.length === 1 ? [shellCall] : []
      })
      await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
        const session = await tree.startSession('run once')
        await pollUntil(
          'first run terminal',
          () => historyOf(tree, session),
          entries => entries.filter(e => e.kind === 'run.terminal').length >= 1,
        )
        expect(bodies).toHaveLength(2)
        expect(blockIn(bodies[0], 'session.recent-tool-calls')).toEqual({ calls: [] })
        expect(blockIn(bodies[1], 'session.recent-tool-calls')).toEqual({
          calls: [{ id: 'call_echo_alpha', tool: 'Shell execute', target: 'echo alpha' }],
        })

        const sent = await tree.cli([
          'send-input',
          '--session',
          session,
          '--text',
          'say hello without tools',
        ])
        expect(sent.status, sent.stderr).toBe(0)
        await pollUntil(
          'second run terminal',
          () => historyOf(tree, session),
          entries => entries.filter(e => e.kind === 'run.terminal').length >= 2,
        )
        expect(bodies).toHaveLength(3)
        const matches = [
          ...(bodies[2] ?? '').matchAll(/<block key=\\"session\.recent-tool-calls\\"/gu),
        ]
        expect(matches).toHaveLength(2)
      })
    },
  )
})
