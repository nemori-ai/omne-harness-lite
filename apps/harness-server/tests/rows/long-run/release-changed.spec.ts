// @module-tag slow
// Evidence is of the file as it was looked at: once it is written again, the ask it stood for is open again.
import { expect, it } from 'vitest'
import { onReleaseTree, toolResults, type ScriptedToolCall } from '../../support/release-tree.ts'
import { endedRuns } from '../authorization/release-flow-support.ts'
import { reminders } from '../goal/journey.ts'
import { agentThat, ASKED_FIRST, letsItOpen, looks, meets, OPENS } from './journey.ts'

const files = (id: string, command: string, params: object): ScriptedToolCall => ({
  id,
  tool: 'Files',
  arguments: JSON.stringify({ command, intent: 'keep the notes', params }),
})
const PATH = 'CHANGELOG.md'
const write = (id: string, mode: string, text: string) =>
  files(id, 'write', { path: PATH, mode, text })
const read = (id: string) => files(id, 'read', { path: PATH })

it(
  'what the agent writes to a file after it said the ask on it is met opens the ask again before the work ends, and only that one',
  { timeout: 120_000 },
  async () => {
    const { requests, script } = agentThat([
      [OPENS],
      [write('call-write', 'create', '- 首页提速')],
      [looks('call-look'), read('call-read')],
      [meets('call-met-1', ['R1'], 'call-look'), meets('call-met-2', ['R2'], 'call-read')],
      [write('call-more', 'append', '\n- 图也压了')],
      [],
      [read('call-read-again')],
      [meets('call-met-again', ['R2'], 'call-read-again')],
      [],
    ])
    const options = {
      script,
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
    } as const
    await onReleaseTree(options, async tree => {
      const session = await tree.startSession('把首页弄快，改动写进 CHANGELOG', 'general-purpose')
      await letsItOpen(tree, session)
      const entries = await endedRuns(tree, session, 1)
      const sentBack = reminders(entries).filter(text => text.includes(ASKED_FIRST))
      expect(sentBack).toHaveLength(1)
      expect(sentBack[0]).toContain('R2 ')
      expect(sentBack[0]).not.toContain('R1 ')
      expect(toolResults(entries).at(-1)).toContain('Nothing is open.')
      expect(requests).toHaveLength(9)
    })
  },
)
