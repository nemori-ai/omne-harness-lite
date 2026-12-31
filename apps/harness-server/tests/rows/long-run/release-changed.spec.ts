// @module-tag slow
// Evidence is of the file as it was looked at: once it is written again, the ask it stood for is open again.
import { appendFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { cliOk } from '../../support/planned-model.ts'
import { drbOfWorkspaces, registeredProject } from '../../support/workspaces.ts'
import { onReleaseTree, toolResults, type ScriptedToolCall } from '../../support/release-tree.ts'
import { endedRuns, sendInput } from '../authorization/release-flow-support.ts'
import { reminders } from '../goal/journey.ts'
import { agentThat, ASKED_FIRST, letsItOpen, looks, meets, OPENS, records } from './journey.ts'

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

it(
  'what others change in a file the agent looked at opens the ask again too, and the change needs an outcome of its own',
  { timeout: 180_000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'long-run-changed-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const steps: ScriptedToolCall[][] = []
    const { script } = agentThat(steps)
    const options = {
      script,
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
    } as const
    await onReleaseTree(options, async tree => {
      const shop = await registeredProject(tree, root, 'shop')
      const path = join(shop.directory, 'README.md')
      const readsIt = (id: string) => files(id, 'read', { path })
      steps.push(
        [OPENS],
        [looks('call-look'), readsIt('call-read')],
        [meets('call-met-1', ['R1'], 'call-look'), meets('call-met-2', ['R2'], 'call-read')],
        [],
        [],
        [readsIt('call-read-again')],
        [records('call-mended', { words: 'new', mended: '照改过的 README 又核了一遍' })],
        [meets('call-met-again', ['R2'], 'call-read-again')],
        [],
      )
      const created = await cliOk(tree, ['create-session', '--definition', 'general-purpose'])
      const session = String(created.body['session'])
      const drb = await drbOfWorkspaces(tree, [shop])
      await cliOk(tree, ['select-resource', '--session', session, '--drb', drb])
      await sendInput(tree, session, '把首页弄快，改动写进 README')
      await letsItOpen(tree, session)
      await endedRuns(tree, session, 1)

      appendFileSync(path, '价格改成按月付\n')
      await sendInput(tree, session, '接着做')
      const entries = await endedRuns(tree, session, 2)
      const asked = reminders(entries).filter(text => text.includes(ASKED_FIRST))
      expect(asked).toHaveLength(1)
      expect(asked[0]).toMatch(/C1 .*README\.md changed by others/u)
      expect(asked[0]).toMatch(/R2 [^\n]*\n\s+.*README\.md was changed by others after you looked/u)
      expect(toolResults(entries).at(-1)).toContain('Nothing is open.')
    })
  },
)
