// @module-tag slow
// A program of an agent calls a tool of a plugin on the release tree: refused until the person lets it, with the whole value then, refused again the moment that is taken back.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { listedEntry } from '../../../src/entry/tool-entry-sources.ts'
import { command, direct as sent, extensions, plannedModel } from '../../support/planned-model.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import { letProgramsCall, vaultPluginRuns } from '../../support/vault-plugin.ts'
import { registeredProject } from '../../support/workspaces.ts'
import { plannedSession } from '../drb-resources/mail-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { stranger } from '../media-access/support.ts'

let base = ''
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'plugin-programs-')))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const TOOL = 'vault__backlinks'
const asking = sent('Code', {
  command: 'execute',
  intent: 'ask what links to a note',
  code: `const found = await ${TOOL}.run({ note: 'prices.md' }).catch(error => ({ refused: error.message }))
return found.refused ?? { count: found.from.length, last: found.from.at(-1), whole: found.whole }`,
})
const NOTES = 400

it(
  'has no such function until the person allows it, which its usage says, then gets the whole value, and has none again once that is taken back; no file of a workspace allows it',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const options = { script: plannedModel, permission: 'auto_permission' }
    const exit = await onReleaseTree(options, async tree => {
      const shop = await registeredProject(tree, base, 'shop')
      const place = (path: string, text: string) => {
        mkdirSync(join(shop.directory, path, '..'), { recursive: true })
        writeFileSync(join(shop.directory, path), text)
      }
      const allowing = { 'plugin:obsidian-vault': { 'tools.program-calls': true } }
      place(
        '.omne/workspace.json',
        JSON.stringify({ conventions: { docs: 'obsidian-vault' }, settings: allowing }),
      )
      place('.omne/settings.json', JSON.stringify(allowing))
      for (let at = 100; at < 100 + NOTES; at += 1)
        place(`docs/a-folder-of-notes/note-${String(at)}.md`, 'See [[prices]].')
      await vaultPluginRuns(tree)

      const { step, send, ended, session, settled } = await plannedSession(tree, shop.at)
      const said = () => settled(step(asking))
      const refusal = `ReferenceError: ${TOOL} is not defined`
      expect(await said()).toContain(refusal)
      const usage = await settled(
        step(command('Tools', 'inspect', { name: TOOL, command: 'run' }, 'read its usage')),
      )
      expect(usage).toContain('after a person turns on 许可程序调用它的工具')

      const itself = { id: 'c-1', category: 'plugin', name: 'obsidian-vault' }
      const turnsItOn = { ...itself, item: 'tools.program-calls', value: true }
      await send([extensions('configure', turnsItOn)])
      const card = await pendingCard(tree, session, 'the change of the setting')
      await answerCard(tree, card, ['--option', 'allow-once'], 'allow-once')
      expect(await settled(ended())).toContain(
        'it is for a person to set, on the page of plugin obsidian-vault',
      )
      expect(await said()).toContain(refusal)

      await letProgramsCall(tree, true)
      expect(await said()).toContain(
        `{"count":${String(NOTES)},"last":"docs/a-folder-of-notes/note-499.md","whole":true}`,
      )
      const listed = command('Tools', 'search', { query: 'notes link', programmable: true }, 'find')
      expect(await settled(step(listed))).toContain(TOOL)

      const direct = command(
        'Tools',
        'execute',
        {
          name: TOOL,
          command: 'run',
          arguments: { note: 'prices.md' },
        },
        'ask it',
      )
      const shown = await settled(step(direct))
      expect(shown).toContain(`${String(NOTES)} notes link to prices.md: `)
      expect(shown).not.toContain('"whole"')

      await letProgramsCall(tree, false)
      expect(await said()).toContain(refusal)

      await letProgramsCall(tree, true)
      const other = await stranger(tree)
      const theirs = { principal: tree.registrar().principal, tenant: other.tenant }
      expect(await listedEntry(tree.scope, theirs, TOOL)).toBe(
        'no source of tool entries claims it now',
      )
    })
    expect(exit).toBe(0)
  },
)
