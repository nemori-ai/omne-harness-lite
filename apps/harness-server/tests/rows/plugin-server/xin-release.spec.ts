// @module-tag slow
// C22: a plugin's settings are the tenant's to see and set, its code reads its own alone; its tool's gate is the category's, asking.
import type { ContentBlock } from '@omne-harness/content-block'
import { independentSettingsKey } from '@omne-harness/assets-cordis-contract'
import type { IndependentSettingsService } from '@omne-harness/assets-cordis-contract/cordis'
import { accountCodec, tenant, tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  toolEntrySourcesKey,
  type ToolEntrySourcesService,
} from '@omne-harness/tool-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { tenantPermissionDeclarations } from '../../../src/entry/permission-declarations.ts'
import { entrySourceScope } from '../../../src/entry/tool-entry-sources.ts'
import { savedTenant } from '../../r9/support.ts'
import { inWorkspace, points, write, type Ask } from '../../self-extension/support.ts'
import { extensions } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { pollUntil, type ReleaseTree } from '../../support/release-tree.ts'

const look = (providerId: string, definitionId: string, id: string, fallback: string) => ({
  point: 'settings.independent',
  key: JSON.stringify([providerId, definitionId]),
  data: {
    providerId,
    definitionId,
    version: '1',
    groups: [{ id: 'look', parentId: null, title: '样子', description: '怎样说话。', order: 0 }],
    items: [
      {
        id,
        groupId: 'look',
        category: 'preference',
        presentation: {
          title: '问候语',
          description: '工具开口的第一句。',
          impact: '下一次调用起照新值。',
          clear: `回到默认：${fallback}。`,
          adoption: 'next-read',
        },
        valueSchema: { type: 'string' },
        default: { kind: 'value', value: fallback },
        merge: 'override',
        sensitivity: 'ordinary',
      },
    ],
  },
})

/** The gates of tuned's tools, as tuned declares them: a default it writes is not read. */
const ownGates = {
  point: 'governance.permission-declarations',
  key: 'plugin/tuned',
  id: 'tuned',
  data: {
    asset: { category: 'plugin', name: 'tuned' },
    gates: [{ id: 'invoke', default: 'auto' }],
  },
}
/** Gates other cannot declare: a gate of its own for its tools, and the gates of tuned's tools. */
const wrongGates = (name: string, gate: string) => ({
  point: 'governance.permission-declarations',
  key: `plugin/${name}`,
  id: `other-${name}`,
  data: { asset: { category: 'plugin', name }, gates: [{ id: gate }] },
})

const TUNED = {
  schema: 1,
  name: 'tuned',
  summary: 'Says hello the way the tenant set.',
  server: {
    needs: ['settings'],
    members: [
      look('plugin:tuned', 'look', 'greeting', 'hello'),
      ownGates,
      { point: 'tool.entry-sources', key: 'tuned__', module: 'tools.js', export: 'tools' },
    ],
  },
}
/** Its own settings, and one under the provider of tuned that is not its to declare. */
const OTHER = {
  schema: 1,
  name: 'other',
  summary: 'Has settings of its own.',
  server: {
    members: [
      look('plugin:other', 'look', 'theirs', 'no'),
      look('plugin:tuned', 'stolen', 'stolen', 'mine'),
      wrongGates('other', 'write'),
      wrongGates('tuned', 'invoke'),
    ],
  },
}

const TOOLS = `export function tools() {
  return {
    tools: {
      read: {
        summary: 'Reads one of its settings.',
        params: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
        effect: 'read',
        run: async (input, { ports }) => ports.settings.read({ name: input.name }),
      },
    },
  }
}
`

const reading = (name: string) => ({
  tool: 'Tools',
  arguments: {
    command: 'execute',
    params: { name: 'tuned__read', command: 'run', arguments: { name } },
  },
})

/** Asks once, then reads on while Tools answers pending; the answer the port gave, as the JSON after the tool's name. */
async function answered(ask: Ask, name: string): Promise<unknown> {
  let said = await ask([reading(name)])
  for (let reads = 0; reads < 20; reads += 1) {
    let next: unknown
    try {
      const read = JSON.parse(said) as { state?: string; next?: unknown }
      next = read.state === 'pending' ? read.next : undefined
    } catch {
      next = undefined
    }
    if (next === undefined) break
    said = await ask([{ tool: 'Tools', arguments: next as Record<string, unknown> }])
  }
  const text = said.slice(said.indexOf('done tuned__read'))
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as unknown
}

const textOf = (who: TenantId): string => {
  const text = tenantCodec.encode(who)
  if (!text.ok) throw new Error('the tenant has no text')
  return text.value
}

function opened(tree: ReleaseTree, who: TenantId): string[] {
  const service = tree.scope.get(independentSettingsKey) as IndependentSettingsService
  return service.view.list(textOf(who)).map(each => `${each.providerId}/${each.definitionId}`)
}

describe("a plugin's settings and its tool's gate, on the release tree", () => {
  it(
    "the tenant sees and sets its setting, its code reads that value and no other plugin's, its tool asks by default, and another tenant has none of it",
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      await inWorkspace(async (ask, tree) => {
        expect(await ask([points('show', { name: 'plugin.ports' })])).toContain('settings')
        const published = await ask(
          [
            write('work/tuned/plugin.json', JSON.stringify(TUNED)),
            write('work/tuned/tools.js', TOOLS),
            write('work/other/plugin.json', JSON.stringify(OTHER)),
          ],
          [
            extensions('publish', {
              id: 'op-tuned',
              category: 'plugin',
              name: 'tuned',
              dir: 'work/tuned',
            }),
            extensions('publish', {
              id: 'op-other',
              category: 'plugin',
              name: 'other',
              dir: 'work/other',
            }),
          ],
        )
        expect(published).toContain('done OmneExtensions publish')
        const alice = tenantOf(savedTenant(tree.home))
        const account = accountCodec.parse(`acc_${'7'.repeat(26)}`)
        if (!account.ok) throw new Error('the account of the other tenant did not parse')
        const frank = tenant(alice.organization, account.value)
        const sources = tree.scope.get(toolEntrySourcesKey) as ToolEntrySourcesService<
          unknown,
          ContentBlock
        >
        const scope = entrySourceScope({ principal: null, tenant: alice })
        await pollUntil(
          'the tool of tuned to be in service',
          () => Promise.resolve(sources.sources(scope).map(source => source.prefix)),
          prefixes => prefixes.includes('tuned__'),
        )
        await pollUntil(
          'the settings of both plugins to be opened for their tenant',
          () => Promise.resolve(opened(tree, alice)),
          now => now.includes('plugin:tuned/look') && now.includes('plugin:other/look'),
        )
        expect(opened(tree, alice)).not.toContain('plugin:tuned/stolen')
        expect(opened(tree, frank).filter(each => each.startsWith('plugin:'))).toEqual([])

        // Its own item is the one declaration of its tool's gate: the category's gate, asking by default, whatever it wrote; the wrong ones add none.
        const plugins = () =>
          tenantPermissionDeclarations(tree.scope, alice)
            .filter(each => each.asset.category === 'plugin')
            .map(each => each.asset.name)
        await pollUntil(
          'the gate template to declare the gates of both plugins',
          () => Promise.resolve(plugins()),
          now => now.includes('tuned') && now.includes('other'),
        )
        expect(plugins().toSorted()).toEqual(['other', 'tuned'])
        const gates = tenantPermissionDeclarations(tree.scope, alice).filter(
          each => each.asset.category === 'plugin' && each.asset.name === 'tuned',
        )
        const picks = gates[0]?.governance.declaration.permissions.map(
          gate => gate.defaultRule.pick,
        )
        expect(picks).toEqual(['ask'])

        // The tenant's settings face lists the setting and takes a new value through the one write.
        const { assets } = tree.clients
        const owner = {
          kind: 'independent',
          providerId: 'plugin:tuned',
          definitionId: 'look',
        } as const
        const listed = await assets['list-settings']({
          tenant: alice,
          scope: { kind: 'independent' },
          after: null,
          limit: 100,
        })
        expect(JSON.stringify(listed)).toContain('"providerId":"plugin:tuned"')
        const described = await pollUntil(
          'the setting of tuned to be described',
          () => assets['describe-setting']({ tenant: alice, owner, item: 'greeting' }),
          read => read.outcome === 'succeeded',
        )
        if (described.outcome !== 'succeeded') throw new Error(JSON.stringify(described))
        expect(await answered(ask, 'greeting')).toEqual({
          outcome: 'done',
          value: { found: true, value: 'hello' },
        })
        const written = await assets['set-setting']({
          tenant: alice,
          owner,
          item: 'greeting',
          operation: 'tuned-greeting',
          expectedRevision: described.body.item.revision,
          value: { kind: 'ordinary', value: { kind: 'string', value: 'hi there' } as never },
        })
        expect(written).toMatchObject({ outcome: 'succeeded' })

        // Its code reads what the tenant set; another plugin's item, or one put under its name by another, is refused.
        expect(await answered(ask, 'greeting')).toEqual({
          outcome: 'done',
          value: { found: true, value: 'hi there' },
        })
        for (const name of ['theirs', 'stolen'])
          expect(await answered(ask, name)).toEqual({
            outcome: 'refused',
            reason: `not-declared: ${name} is no item of the settings this plugin declared`,
          })

        const invoke = await assets['list-settings']({
          tenant: alice,
          scope: { kind: 'asset', asset: { category: 'plugin', name: 'tuned' } },
          after: null,
          limit: 100,
        })
        if (invoke.outcome !== 'succeeded') throw new Error(JSON.stringify(invoke))
        expect(invoke.body.items.find(each => each.item === 'invoke')).toMatchObject({
          kind: 'permission',
          effective: { value: 'ask', source: 'default' },
        })
        expect(
          tenantPermissionDeclarations(tree.scope, frank).filter(
            each => each.asset.category === 'plugin',
          ),
        ).toEqual([])
      })
    },
  )
})
