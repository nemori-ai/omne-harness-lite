// @module-tag slow
// The sample plugin of a directory convention reads it through the port workspace-files, on the release tree (TL-95).
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { recipeBoxExemplar } from '../../../src/rows/workspace/exemplar.ts'
import { savedTenant } from '../../r9/support.ts'
import { command, plannedModel } from '../../support/planned-model.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import { registeredProject } from '../../support/workspaces.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { plannedSession } from '../drb-resources/mail-tree.ts'

const NAME = 'recipe-box'
const { files } = recipeBoxExemplar.item

let base = ''
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'files-port-release-')))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const using = (input: object) =>
  command(
    'Tools',
    'execute',
    { name: 'recipes__using', command: 'run', arguments: { ingredient: 'leek', ...input } },
    'find the dishes',
  )

let versions = 0
/** Publishes the sample with these ports, and waits until the server runs that version. */
async function published(tree: ReleaseTree, needs: readonly string[]) {
  const manifest = JSON.parse(files['plugin.json']!) as { server: object }
  const next = { ...manifest, server: { ...manifest.server, needs } }
  const made = await uploadPlugin(
    tree.clients.assets,
    tenantOf(savedTenant(tree.home)),
    NAME,
    { ...files, 'plugin.json': JSON.stringify(next) },
    `recipes-${String(++versions)}`,
  )
  if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
  const states = () =>
    (tree.scope.get(pluginServerKey) as PluginServerService).states(savedTenant(tree.home))
  await pollUntil(
    `version ${String(versions)} to run`,
    () => states()?.get(NAME),
    state => state?.kind === 'loaded' && made.body.version.endsWith(state.version),
  )
  const owner = { kind: 'asset', category: 'plugin', name: NAME } as const
  const tenant = tenantOf(savedTenant(tree.home))
  const read = () => tree.clients.assets['describe-setting']({ tenant, owner, item: 'invoke' })
  const wanted = needs.length === 1 ? 'auto' : 'ask'
  const gate = await pollUntil(
    `invoke to be ${wanted} by default`,
    read,
    each =>
      each.outcome === 'succeeded' &&
      each.body.item.kind === 'permission' &&
      each.body.item.default === wanted,
  )
  if (gate.outcome !== 'succeeded') throw new Error(gate.outcome)
  return { tenant, owner, gate: gate.body.item }
}

it(
  'a tool that needs only that port reads what its plugin interprets without a card; with a port that can do more it asks, until the person says otherwise',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const exit = await onReleaseTree(
      { script: plannedModel, permission: 'auto_permission' },
      async tree => {
        const shop = await registeredProject(tree, base, 'shop')
        const place = (path: string, text: string) => {
          mkdirSync(join(shop.directory, path, '..'), { recursive: true })
          writeFileSync(join(shop.directory, path), text)
        }
        place('.omne/workspace.json', '{ "conventions": { "docs": "recipe-box" } }')
        place('docs/soup.md', 'leek, potato')
        place('docs/pie.md', 'apple')
        place('docs/feast.md', `${'bread and more bread\n'.repeat(30_000)}leek`)
        place('src/secret.md', 'leek')
        await published(tree, ['workspace-files'])

        const { step, send, ended, session, settled } = await plannedSession(tree, shop.at)
        const call = (input: object = {}) => settled(step(using(input)))
        expect(await call()).toContain('{"using":["docs/feast.md","docs/soup.md"],"unread":[]}')
        expect(await call({ box: 'src' })).toContain('may read docs')

        const nowhere = await plannedSession(tree)
        const elsewhere = (input: object) => nowhere.settled(nowhere.step(using(input)))
        expect(await elsewhere({})).toContain('attach that workspace to the session first')
        const named = await elsewhere({ instance: shop.instance })
        expect(named).toContain('attach that workspace to the session first')
        expect(named).not.toContain('soup')

        const more = await published(tree, ['workspace-files', 'storage'])
        await send([using({})])
        const card = await pendingCard(tree, session, 'the call of the tool')
        expect(card.question).toMatchObject({ kind: 'release', target: { tool: 'recipes__using' } })
        await answerCard(tree, card, ['--option', 'allow-once'], 'allow-once')
        expect(await settled(ended())).toContain('"docs/soup.md"')

        const set = await tree.clients.assets['set-setting']({
          tenant: more.tenant,
          owner: more.owner,
          item: 'invoke',
          operation: 'recipes-auto',
          expectedRevision: more.gate.revision,
          value: { kind: 'permission', pick: 'auto' },
        })
        expect(set.outcome).toBe('succeeded')
        const last = await published(tree, ['workspace-files', 'storage', 'web'])
        expect(last.gate).toMatchObject({ default: 'ask', own: 'auto' })
        expect(await call()).toContain('"docs/soup.md"')
      },
    )
    expect(exit).toBe(0)
  },
)
