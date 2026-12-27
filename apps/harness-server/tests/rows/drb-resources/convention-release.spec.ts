// @module-tag slow
// A DRB on the release tree whose member is a vault: what links to a note is asked through it, once the person lets programs call the tools of the plugin.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { drbCall, plannedModel } from '../../support/planned-model.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import { letProgramsCall, vaultPluginRuns } from '../../support/vault-plugin.ts'
import { registeredProject } from '../../support/workspaces.ts'
import { plannedSession } from './mail-tree.ts'
import { drbsAs } from './person.ts'

let base = ''
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'drb-vault-')))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const LACKS =
  'missing condition: a DRB does it as a program call, and program calls of the tools of the plugin obsidian-vault are not allowed. A person allows them in the settings of the plugin obsidian-vault: 许可程序调用它的工具 (tools.program-calls). Until then call vault__backlinks run yourself with Tools'

it(
  'asks what links to a note through a member that is a vault: not until programs may, within the member alone, and not once the convention is gone',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const options = { script: plannedModel, permission: 'auto_permission' }
    const exit = await onReleaseTree(options, async tree => {
      const shop = await registeredProject(tree, base, 'shop')
      const place = (path: string, text: string) => {
        mkdirSync(join(shop.directory, path, '..'), { recursive: true })
        writeFileSync(join(shop.directory, path), text)
      }
      place('.omne/workspace.json', '{ "conventions": { "docs": "obsidian-vault" } }')
      place('docs/prices.md', '# Prices')
      place('docs/home.md', 'See [[prices]].')
      place('docs/rules/refunds.md', 'As in [[prices]].')
      place('src/readme.md', '[[prices]]')
      await vaultPluginRuns(tree)

      const { step, settled } = await plannedSession(tree, shop.at)
      const member = (name: string, directory: string) => ({
        ref: {
          kind: 'workspace',
          identity: shop.workspace,
          scope: { instance: shop.instance, directory },
        },
        role: { name, purpose: name },
      })
      const made = await settled(
        step(
          drbCall('create', {
            title: 'shop',
            purpose: 'keep the notes right',
            scope: '',
            members: [
              member('vault', 'docs'),
              member('rules', 'docs/rules'),
              member('code', 'src'),
            ],
            request: 'make-shop',
            use: true,
          }),
        ),
      )
      expect(made).toMatch(/^done DRB create/u)
      const act = (operation: string, input: object = { note: 'prices.md' }) =>
        settled(step(drbCall('do', { operation, input })))

      const shown = await settled(step(drbCall('show', {})))
      const { members } = JSON.parse(shown.slice(shown.indexOf('{'))) as {
        members: readonly Readonly<{ operations: readonly Record<string, unknown>[] }>[]
      }
      const brought = members.map(({ operations }) =>
        operations.find(({ name }) => name === 'backlinks'),
      )
      expect(brought).toEqual([
        {
          name: 'backlinks',
          summary: `Lists the notes that link to a note. Brought by the convention Obsidian 库 of this directory. Not now: ${LACKS}.`,
          parameters: {
            type: 'object',
            properties: {
              note: {
                type: 'string',
                description: 'Here it is relative to the directory of this member.',
              },
            },
            required: ['note'],
            additionalProperties: false,
          },
          effect: 'internal',
          conditions: [],
        },
        expect.objectContaining({ name: 'backlinks' }),
        undefined,
      ])
      expect(await act('vault.backlinks')).toContain(`DRB do did not run: ${LACKS}`)

      await letProgramsCall(tree, true)
      expect(await act('vault.backlinks')).toContain(
        '{"note":"prices.md","vault":"docs","where":"here","from":["docs/home.md","docs/rules/refunds.md"],"whole":true}',
      )
      expect(await act('rules.backlinks')).toContain(
        '{"note":"prices.md","vault":"docs/rules","where":"not-looked","from":["docs/rules/refunds.md"],"whole":true}',
      )
      expect(await act('rules.backlinks', { note: 'gone.md' })).toContain(
        '{"note":"gone.md","vault":"docs/rules","where":"not-looked","from":[],"whole":true}',
      )
      expect(await act('vault.backlinks', { note: 'gone.md' })).toContain(
        '{"note":"gone.md","vault":"docs","where":"nowhere","from":[],"whole":true}',
      )
      expect(await act('rules.backlinks', { note: '../home.md' })).toContain(
        'DRB do did not run: note: path leaves this member by ..',
      )
      const strayed = await act('rules.stray', { note: 'docs/home.md' })
      expect(strayed).toContain('{"path":"docs/home.md","kind":"refused","reason":"outside"}')
      expect(strayed).toContain('"entries":[{"name":"docs","kind":"directory"}]')
      const torn = await act('rules.stray', { note: 'boom' })
      expect(torn).toContain(
        'Error: the index is torn. This tool only reads, so nothing was changed',
      )
      expect(torn).not.toContain('not known')
      expect(await act('code.backlinks')).toContain('this member has no operation "backlinks"')

      await letProgramsCall(tree, false)
      expect(await act('vault.backlinks')).toContain(`DRB do did not run: ${LACKS}`)
      const asPerson = drbsAs(tree)
      const listed = await asPerson('list', { state: 'open', text: '', limit: 10 })
      const drb = (listed.body['drbs'] as readonly Readonly<{ id: string }>[])[0]!.id
      const byPerson = await asPerson('do', {
        drb,
        operation: 'vault.backlinks',
        input: { note: 'prices.md' },
        request: null,
      })
      expect(JSON.stringify(byPerson)).toContain('docs/rules/refunds.md')

      place('.omne/workspace.json', '{}')
      expect(await act('vault.backlinks')).toContain('this member has no operation "backlinks"')
      expect(await act('vault.list', {})).toContain('home.md')
    })
    expect(exit).toBe(0)
  },
)
