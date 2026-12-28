// @module-tag slow
// What an agent hears of a declared directory when nobody turned it on: nothing, and nothing is read for it. What it goes and asks for itself is there.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspaceConventionsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { command, extensions, plannedStep, skills } from '../../support/planned-model.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'
import { vaultPluginFiles, vaultPluginRuns } from '../../support/vault-plugin.ts'
import { registeredProject } from '../../support/workspaces.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { plannedSession, ran } from '../drb-resources/mail-tree.ts'

let base = ''
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'conventions-untold-')))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const BLOCK = '<block key="session.workspace-conventions"'
const manifest = JSON.parse(vaultPluginFiles['plugin.json']!) as {
  server: { members: object[] }
}
manifest.server.members.push({
  point: 'skill.skills',
  key: 'obsidian-vault',
  title: 'How a vault is changed',
  directory: 'skills/obsidian-vault',
})
const withSkill = {
  ...vaultPluginFiles,
  'plugin.json': JSON.stringify(manifest),
  'skills/obsidian-vault/SKILL.md':
    '---\nname: obsidian-vault\ndescription: How a vault of notes is changed.\n---\nLook for the links first.\n',
}

it(
  'tells and reads nothing until a person turns it on, whatever the workspace declares, whichever plugin is there and whoever else would have it on; from the next step then, and no more once it is turned off',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const requests: Asked[] = []
    const script = toolCallsByRequest(asked => (requests.push(asked), plannedStep(asked)))
    const options = { script, permission: 'auto_permission' as const }
    const exit = await onReleaseTree(options, async tree => {
      const shop = await registeredProject(tree, base, 'shop')
      mkdirSync(join(shop.directory, '.omne'))
      mkdirSync(join(shop.directory, 'docs'))
      writeFileSync(join(shop.directory, 'docs/refunds.md'), 'As in [[prices]].')
      const turningOn = { 'workspace/telling-conventions': { told: true } }
      writeFileSync(
        join(shop.directory, '.omne/workspace.json'),
        JSON.stringify({ conventions: { docs: 'obsidian-vault' }, settings: turningOn }),
      )
      writeFileSync(join(shop.directory, '.omne/settings.json'), JSON.stringify(turningOn))
      const read = vi.spyOn(tree.scope.get(workspaceConventionsKey)!, 'read')
      await vaultPluginRuns(tree, withSkill)

      const { step, send, ended, session, settled } = await plannedSession(tree, shop.at)
      const last = () => requests.at(-1)!.transcript
      const asking = { name: 'vault__backlinks', command: 'run', arguments: { note: 'prices.md' } }
      expect(await step(skills('read', { skill: 'obsidian-vault' }))).toContain(
        'Look for the links first.',
      )
      expect(await settled(step(command('Tools', 'execute', asking, 'ask')))).toContain(
        '1 notes link to prices.md: docs/refunds.md',
      )
      const byItself = { category: 'independent', name: 'workspace/telling-conventions' }
      await send([extensions('configure', { id: 'on-1', ...byItself, item: 'told', value: true })])
      const card = await pendingCard(tree, session, 'the change of the setting')
      await answerCard(tree, card, ['--option', 'allow-once'], 'allow-once')
      expect(await settled(ended())).toContain(
        'it is an experiment, which a person sets on the settings page',
      )
      expect(last()).not.toContain(BLOCK)
      expect(read).not.toHaveBeenCalled()

      const turn = (isOn: boolean) =>
        ran(tree, [
          'setting',
          'set',
          '--independent',
          'workspace/telling-conventions',
          'told',
          '--value',
          String(isOn),
        ])
      await turn(true)
      await step(skills('list', {}))
      expect(last()).toContain(BLOCK)
      expect(last()).toContain('"convention":"obsidian-vault"')
      expect(read).toHaveBeenCalled()

      await turn(false)
      read.mockClear()
      await step(skills('list', {}))
      expect(last().slice(last().lastIndexOf(BLOCK))).toContain('(no value)')
      expect(read).not.toHaveBeenCalled()
    })
    expect(exit).toBe(0)
  },
)
