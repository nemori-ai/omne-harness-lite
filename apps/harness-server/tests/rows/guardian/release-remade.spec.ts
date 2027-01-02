// @module-tag slow
// What the agent made from a file somebody changed since is brought after it without a card: the reviewer is told so by programs.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { cliOk } from '../../support/planned-model.ts'
import { onReleaseTree, type ScriptedToolCall } from '../../support/release-tree.ts'
import { registeredProject } from '../../support/workspaces.ts'
import { endedRuns, sendInput } from '../authorization/release-flow-support.ts'
import { agentThat } from '../long-run/journey.ts'
import { reviewing } from './reviewing.ts'

const files = (id: string, command: string, params: object): ScriptedToolCall => ({
  id,
  tool: 'Files',
  arguments: JSON.stringify({ command, intent: 'keep the list', params }),
})

it(
  'a list is brought after the prices it was made from once the person changed them, and nothing of it is told before',
  { timeout: 180_000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'guardian-remade-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const { script } = agentThat([
      [files('call-read', 'read', { path: 'prices.csv' })],
      [files('call-write', 'write', { path: 'total.md', mode: 'create', text: 'bamboo 45\n' })],
      [],
      [files('call-see', 'read', { path: 'total.md' })],
      [files('call-edit', 'edit', { path: 'total.md', old_text: '45', new_text: '52' })],
      [],
    ])
    const review = reviewing(script, shown => ({
      risk: 'low',
      basis:
        shown.made_from !== undefined ? 'expected' : review.asked.length > 1 ? 'none' : 'explicit',
    }))
    await onReleaseTree({ script: review.script, permission: 'auto_permission' }, async tree => {
      const shop = await registeredProject(tree, root, 'shop')
      const [prices, total] = ['prices.csv', 'total.md'].map(name => join(shop.directory, name))
      writeFileSync(prices!, 'bamboo,45\n')
      const created = await cliOk(tree, [
        'create-session',
        '--definition',
        'general-purpose',
        ...shop.at,
      ])
      const session = String(created.body['session'])
      await sendInput(tree, session, 'make total.md from prices.csv')
      await endedRuns(tree, session, 1)
      expect(readFileSync(total!, 'utf8')).toBe('bamboo 45\n')

      writeFileSync(prices!, 'bamboo,52\n')
      await sendInput(tree, session, 'we are closed on Mondays')
      await endedRuns(tree, session, 2)
      expect(readFileSync(total!, 'utf8')).toBe('bamboo 52\n')
      expect(await tree.cards({ sessionRef: session })).toEqual([])
      expect(review.shown().map(({ made_from }) => made_from)).toEqual([
        undefined,
        [{ file: 'total.md', others_changed_since: ['prices.csv'] }],
      ])
    })
  },
)
