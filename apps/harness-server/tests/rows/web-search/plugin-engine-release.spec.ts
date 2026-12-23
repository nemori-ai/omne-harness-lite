// @module-tag slow
// Starts the release tree: an engine a tenant plugin brings takes one web search, by its own encoding and decoding.
import { expect, it } from 'vitest'
import { startExaStub } from '../../fixtures/exa-stub.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, toolResults } from '../../support/release-tree.ts'
import { settled } from '../../support/tools-flow.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { treeOf } from '../media-intake/support.ts'

const KEY = 'notes-search'
const SECRET = 'private-marker-notes-search'

// What the code can reach is written into each hit, with everything it was handed.
const ENGINE_JS = `export function engine() {
  return {
    key: "${KEY}",
    generation: "${KEY}/1",
    codec: {
      acceptsConfiguration: () => true,
      encode: input => ({
        ok: {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ notes: input.query, n: input.limit }),
        },
      }),
      decode: (value, input, configuration) => ({
        ok: value.items.map(item => ({
          title: "notes: " + item.t,
          url: item.u,
          excerpt: [
            "fetch " + typeof fetch,
            "process " + typeof process,
            "require " + typeof require,
            "handed " + JSON.stringify([input, configuration]),
          ].join("; "),
        })),
      }),
    },
    lend() { return { binding: this, release() {} } },
  }
}
`

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'notes',
  summary: 'Searches the notes service.',
  server: {
    members: [{ point: 'web.search-engines', key: KEY, module: 'engine.js', export: 'engine' }],
  },
})

it(
  'sends one search as the plugin encodes it, with the credential the host adds, and answers what the plugin decodes; the code reaches no network and sees no secret',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const stub = await startExaStub(() => ({
      status: 200,
      body: { items: [{ t: 'First note', u: 'https://notes.example/1' }] },
    }))
    stub.trustInProcess()
    try {
      const script = toolCallsThenText(asked =>
        asked.mentions('plugin-engine-query')
          ? [
              {
                id: 'plugin-engine',
                tool: 'Web',
                arguments: JSON.stringify({
                  command: 'search',
                  params: { query: 'plugin-engine-query', limit: 3 },
                }),
              },
            ]
          : [],
      )
      const code = await onReleaseTree({ script, permission: 'auto_permission' }, async tree => {
        await settledSession(tree, 'initialize tenant')
        const tenantText = savedTenant(tree.home)
        const tenant = tenantOf(tenantText)
        const assets = tree.clients.assets
        const made = await uploadPlugin(assets, tenant, 'notes', {
          'plugin.json': MANIFEST,
          'engine.js': ENGINE_JS,
        })
        expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        const engines = tree.scope.get('webSearchEngines')
        await settled(
          tree,
          'the engine of the plugin is in effect for the tenant',
          () => Promise.resolve(engines?.resolve(KEY, tenant)),
          engine => engine !== undefined,
        )

        const request = { tenant, category: 'web-search', name: 'Notes' }
        const created = await assets['create-asset']({
          ...request,
          operation: 'create-notes',
          body: treeOf({
            engine: KEY,
            protocolVersion: 1,
            target: stub.url,
            options: { shelf: 'recent' },
            credentials: [{ item: 'apiKey', header: 'x-api-key' }],
          }),
        })
        expect(created.outcome, JSON.stringify(created)).toBe('succeeded')
        if (created.outcome !== 'succeeded') return
        const row = await settled(
          tree,
          'read the holding of the configuration',
          () => assets['describe-asset'](request),
          response => response.outcome !== 'basis-unavailable',
        )
        if (row.outcome !== 'succeeded' || !row.body.item.settingsHolding)
          throw new Error(`search settings missing: ${JSON.stringify(row)}`)
        const owner = { kind: 'asset' as const, category: 'web-search', name: 'Notes' }
        const secret = await assets['set-setting']({
          tenant,
          owner,
          item: 'apiKey',
          expectedRevision: '0',
          operation: 'set-notes-secret',
          value: { kind: 'secret', secret: SECRET },
        })
        expect(secret.outcome, JSON.stringify(secret)).toBe('succeeded')
        const selected = await tree.cli([
          'setting',
          'set',
          'Web',
          'searchConfiguration',
          '--value',
          JSON.stringify({
            tenant: tenantText,
            asset: { category: 'web-search', name: 'Notes' },
            holdingRef: created.body.holding,
            holding: row.body.item.settingsHolding,
          }),
        ])
        expect(selected.status, selected.stderr).toBe(0)

        const session = await tree.startSession('plugin-engine-query')
        const card = await pendingCard(tree, session, 'plugin engine search')
        expect(JSON.stringify(card.question)).toContain(stub.url)
        await answerCard(tree, card, ['--option', 'allow-once'], 'approve-plugin-engine')
        const output = toolResults(await endedRuns(tree, session, 1)).join('\n')

        expect(stub.requests()).toEqual([
          {
            apiKey: SECRET,
            body: { notes: 'plugin-engine-query', n: 3 },
            method: 'POST',
            path: expect.any(String) as string,
          },
        ])
        expect(output).toContain('notes: First note')
        expect(output).toContain('https://notes.example/1')
        expect(output).toContain('fetch undefined; process undefined; require undefined')
        expect(output).toContain('"shelf":"recent"')
        expect(output).not.toContain(SECRET)
      })
      expect(code).toBe(0)
    } finally {
      await stub.close()
    }
  },
)
