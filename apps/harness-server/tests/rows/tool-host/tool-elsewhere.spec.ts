// Which tools of plugins the tool category lists beside the held ones, and when it says that some may be missing.
import { Context } from '@deepseek-ai/cordis'
import { deployment } from '@omne-harness/dynamis'
import { DynamisService, dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { TOOL_ENTRY_SOURCES_POINT } from '@omne-harness/tool-contract/provider'
import { toolEntrySourcesPlugin } from '@omne-harness/tool-cordis-contract/cordis'
import { GUEST_TOOL_CATEGORY } from '@omne-harness/tool-host-local'
import { expect, it } from 'vitest'
import { TOOL_RELEASE_REGISTRANT_KEY } from '../../../src/entry/tool-release.ts'
import { entrySourceScope } from '../../../src/entry/tool-entry-sources.ts'
import { pluginToolsElsewhere } from '../../../src/rows/tool-host/tool-elsewhere.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

const tool = {
  capability: { category: GUEST_TOOL_CATEGORY, name: 'life' },
  availability: { kind: 'available' },
  definition: {
    kind: 'commands',
    name: 'life__order',
    description: 'Orders.',
    gates: [
      { id: 'invoke', title: '调用', default: 'ask' },
      { id: 'order', title: '下单', default: 'ask' },
    ],
    commands: [
      {
        name: 'run',
        summary: 'Places an order.',
        parameters: { kind: 'none' },
        release: { gate: 'order' },
      },
    ],
  },
}
const listing = { ok: { entries: [tool], withheld: [] } }
const failing = { failure: { kind: 'basis-unavailable' } }

async function listed(byTenant: unknown, byDeployment: unknown, declared = true) {
  const root = new Context()
  await root.plugin(DynamisService)
  if (declared) await root.plugin(toolEntrySourcesPlugin)
  const tree = root.get(dynamisKey) as DynamisService
  const tenant = tenantCodec.parse(TENANT)
  if (!tenant.ok) throw new Error('no tenant')
  const own = entrySourceScope({ tenant: tenant.value, principal: null })
  const at = (key: string, scope: readonly string[], answer: unknown) => ({
    point: TOOL_ENTRY_SOURCES_POINT,
    key,
    id: '',
    scope,
    rank: 0,
    digest: key,
    item: {
      prefix: key,
      list: () => Promise.resolve(answer),
      select: () => undefined,
      execute: () => Promise.reject(new Error('unused')),
    },
  })
  tree.put([at('life__', own, byTenant), at('mcp__', deployment, byDeployment)])
  const given = new Map<unknown, unknown>([
    [dynamisKey, tree],
    [TOOL_RELEASE_REGISTRANT_KEY, { principal: {}, tenant: tenant.value }],
  ])
  const ctx = { get: (key: unknown) => given.get(key) } as unknown as Context
  return await pluginToolsElsewhere(ctx).list(TENANT)
}

it('lists a tool of a plugin with the title of its gate, all of it though a source of the deployment cannot be read', async () => {
  const read = await listed(listing, failing)
  expect(read.completeness).toBe('complete')
  expect(read.entries.map(({ name, from }) => [name, from])).toEqual([
    ['life__order', `${GUEST_TOOL_CATEGORY}:life`],
  ])
  expect(read.entries[0]?.summary?.facts).toContainEqual({ name: '权限', text: '下单' })
})

it('says some may be missing when a source a plugin put cannot be read, or the point itself cannot', async () => {
  expect(await listed(failing, listing)).toMatchObject({ entries: [], completeness: 'partial' })
  expect(await listed(listing, listing, false)).toEqual({ entries: [], completeness: 'partial' })
})
