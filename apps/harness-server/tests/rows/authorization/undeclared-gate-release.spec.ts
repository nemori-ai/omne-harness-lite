// @module-tag slow
// A plugin tool that names a gate its plugin does not declare, called through Tools on the release tree (#2394).
// Slow: it starts the release tree and runs a session against it.
import type { Context } from '@deepseek-ai/cordis'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import {
  toolEntrySourcesKey,
  type ToolEntrySourcesService,
} from '@omne-harness/tool-cordis-contract/cordis'
import { guestEntrySource } from '@omne-harness/tool-host-local'
import { expect, it } from 'vitest'
import { defineRow } from '../../../src/row.ts'
import { savedTenant } from '../../r9/support.ts'
import { inForce } from '../../support/gate-in-force.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, type AddedRow, type ReleaseTree } from '../../support/release-tree.ts'
import { settled } from '../../support/tools-flow.ts'
import { plannedSession } from '../drb-resources/mail-tree.ts'
import { command, plannedModel } from '../../support/planned-model.ts'

const PLUGIN = 'ghost'
const PREFIX = `${PLUGIN}__`
// The plugin declares invoke and nothing else, as av-creation did before it declared read.
const DECLARED = {
  point: 'governance.permission-declarations',
  key: `plugin/${PLUGIN}`,
  id: PLUGIN,
  data: { asset: { category: 'plugin', name: PLUGIN }, gates: [{ id: 'invoke' }] },
}
const MANIFEST = JSON.stringify({
  schema: 1,
  name: PLUGIN,
  summary: 'Declares the gate every plugin with tools has, and no other.',
  server: { members: [DECLARED] },
})

// A source the operator installs on the deployment: it names the gate read for a tool of the plugin.
const undeclaredRow = defineRow({
  row: 'undeclared-gate-fixture',
  implementation: 'real',
  manifest: { provides: [], injects: [toolEntrySourcesKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'undeclared-gate-fixture',
    inject: [toolEntrySourcesKey],
    apply(ctx: Context) {
      const lookup = {
        summary: 'Looks a topic up in the notes of the plugin.',
        params: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] },
        effect: 'read',
        gate: 'read',
        run: async (input: { topic: string }) => ({ topic: input.topic, notes: [] }),
      }
      const source = guestEntrySource(
        { tools: { lookup } },
        { key: PREFIX, plugin: PLUGIN, bind: () => ({ ports: {}, close() {} }) },
        {
          resultContract: createToolMessageResultCodec(1).adoption,
          gates: () => new Map([['read', { title: '查阅插件的笔记' }]]),
        },
      )
      const sources = ctx.get(toolEntrySourcesKey) as ToolEntrySourcesService<
        unknown,
        ToolMessageContentBlock
      >
      sources.contribute(source)
    },
  },
})
const UNDECLARED_ROW: AddedRow = {
  id: 'undeclared-gate-fixture',
  plugin: 'undeclaredGateRow',
  config: {},
  definition: undeclaredRow,
}

/** The permission items of the plugin as the person reads them. */
async function itemsOf(tree: ReleaseTree): Promise<readonly string[]> {
  const listed = await tree.clients.assets['list-settings']({
    tenant: tenantOf(savedTenant(tree.home)),
    scope: { kind: 'asset', asset: { category: 'plugin', name: PLUGIN } },
    after: null,
    limit: 50,
  })
  if (listed.outcome !== 'succeeded') return []
  return listed.body.items.flatMap(item => (inForce(item) ? [item.item] : []))
}

const REASON = `The permission declaration of capability plugin/${PLUGIN} has no single invoke binding for gate read.`
const WITHIN_MS = 60_000

it(
  'the call is refused as undecidable without the Agent waiting, the model reads that asking again will not change it, and the host warns once with the tool, the command and the reason',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exit = await onReleaseTree(
      {
        script: plannedModel,
        permission: 'auto_permission',
        addedRows: [UNDECLARED_ROW],
        // The answer to the refused batch is asked of the model while the result that made the
        // batch is not yet acknowledged; the release takes many at once, so the tree takes two.
        unacknowledgedResults: 2,
      },
      async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        const made = await uploadPlugin(tree.clients.assets, tenant, PLUGIN, {
          'plugin.json': MANIFEST,
        })
        expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        // The declaration of the plugin is there, so what is missing is the binding of read alone.
        await settled(
          tree,
          'the declaration of the plugin to be adopted',
          () => itemsOf(tree),
          items => items.includes('invoke'),
        )
        const { step } = await plannedSession(tree)
        const call = command(
          'Tools',
          'execute',
          { name: `${PREFIX}lookup`, command: 'run', arguments: { topic: 'lighting' } },
          'test call',
        )
        let bound: NodeJS.Timeout | undefined
        const ended = await Promise.race([
          step(call),
          new Promise<never>((_, reject) => {
            bound = setTimeout(
              () => reject(new Error(`the call had no result within ${String(WITHIN_MS)} ms`)),
              WITHIN_MS,
            )
          }),
        ]).finally(() => clearTimeout(bound))
        expect(ended).toContain('whether it is allowed cannot be decided in this deployment')
        expect(tree.modelAuthorizations()).toHaveLength(2)
        const logged = tree.records.map(record => JSON.stringify(record))
        expect(logged.filter(line => line.includes('undecidable action'))).toEqual([
          expect.stringContaining(`(Tools execute): ${REASON}`),
        ])
        expect(logged.filter(line => line.includes('waits for a dependency'))).toEqual([])
      },
    )
    expect(exit).toBe(0)
  },
)

const NOT_HELD = `No permission declaration names capability plugin/${PLUGIN}, and the tenant holds no enabled capability of that name under a gated category, so gate read has none.`

it(
  'a tool of a plugin the tenant does not hold is refused as undecidable, and the reason says governance found no holding of it (#2409)',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exit = await onReleaseTree(
      {
        script: plannedModel,
        permission: 'auto_permission',
        addedRows: [UNDECLARED_ROW],
        unacknowledgedResults: 2,
      },
      async tree => {
        // Nothing is uploaded: no declaration names the plugin, and governance reads that the tenant holds none.
        expect(await itemsOf(tree)).toEqual([])
        const { step } = await plannedSession(tree)
        const call = command(
          'Tools',
          'execute',
          { name: `${PREFIX}lookup`, command: 'run', arguments: { topic: 'lighting' } },
          'test call',
        )
        let bound: NodeJS.Timeout | undefined
        const ended = await Promise.race([
          step(call),
          new Promise<never>((_, reject) => {
            bound = setTimeout(
              () => reject(new Error(`the call had no result within ${String(WITHIN_MS)} ms`)),
              WITHIN_MS,
            )
          }),
        ]).finally(() => clearTimeout(bound))
        expect(ended).toContain('whether it is allowed cannot be decided in this deployment')
        const logged = tree.records.map(record => JSON.stringify(record))
        expect(logged.filter(line => line.includes('undecidable action'))).toEqual([
          expect.stringContaining(`(Tools execute): ${NOT_HELD}`),
        ])
        expect(logged.filter(line => line.includes('waits for a dependency'))).toEqual([])
      },
    )
    expect(exit).toBe(0)
  },
)
