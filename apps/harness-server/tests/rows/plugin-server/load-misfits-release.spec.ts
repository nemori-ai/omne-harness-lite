// @module-tag slow
// Loading misfits on the release tree (C204): when a code member throws, lacks a required field, adds an extra field,
// or returns a non-function where a function is declared, the entire plugin is withdrawn with a reason naming the
// member and field, while another plugin of the tenant continues working undisturbed.
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { scopeOfLayer } from '@omne-harness/assets'
import { answerExtensions } from '@omne-harness/assets-tools'
import { list } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { expect, it } from 'vitest'
import { sessionWorkIssuerOf } from '../../../src/entry/principals.ts'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { bindReleaseExtensions } from '../../../src/rows/tool-bindings/extensions.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, toolCallsByRequest } from '../../support/release-tree.ts'

const GOOD_PLUGIN = {
  'plugin.json': JSON.stringify({
    schema: 1,
    name: 'good-neighbor',
    summary: 'A valid sibling plugin that must stay loaded.',
    server: {
      members: [
        {
          point: 'canvas.kinds',
          key: 'good-neighbor.card',
          module: 'kind.js',
          export: 'kind',
        },
      ],
    },
  }),
  'kind.js':
    'export const kind = () => ({ name: "good-neighbor.card", label: "Good", summary: "ok", reference: "ref-1", admit: async () => ({ kind: "admitted" }) })\n',
}

type MisfitCase = Readonly<{
  name: string
  code: string
  expectedFieldOrReason: string
}>

const CASES: readonly MisfitCase[] = [
  {
    name: 'bad-threw',
    code: 'export const kind = () => { throw new Error("EXPORT-BOOM-401") }\n',
    expectedFieldOrReason: 'EXPORT-BOOM-401',
  },
  {
    name: 'bad-missing-field',
    code: 'export const kind = () => ({ name: "bad-missing-field.card", label: "Bad", summary: "missing reference" })\n',
    expectedFieldOrReason: 'reference',
  },
  {
    name: 'bad-extra-field',
    code: 'export const kind = () => ({ name: "bad-extra-field.card", label: "Bad", summary: "s", reference: "r", unexpectedBonus: 1 })\n',
    expectedFieldOrReason: 'unexpectedBonus',
  },
  {
    name: 'bad-not-fn',
    code: 'export const kind = () => ({ name: "bad-not-fn.card", label: "Bad", summary: "s", reference: "r", admit: "not-a-function" })\n',
    expectedFieldOrReason: 'admit',
  },
]

it(
  'withdraws the whole plugin when a code member throws, lacks a field, adds an extra field or puts a non-function at a function field, naming member and field while sibling plugins stand (C204)',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenantRef = savedTenant(tree.home)
      const tenant = tenantOf(tenantRef)
      const scope = scopeOfLayer('tenant', tenantRef)
      const dynamis = tree.scope.get(dynamisKey) as DynamisService
      const pluginServer = tree.scope.get(pluginServerKey) as PluginServerService

      const session = await tree.startSession('hello')
      const issued = sessionWorkIssuerOf(tree.env)({ tenant, session })
      if ('failure' in issued) throw new Error('failed to issue session work principal')
      const controller = new AbortController()
      const extScope = bindReleaseExtensions(
        tree.scope,
        { tenant, principal: issued.ok, request: {} as never } as never,
        { context: { signal: controller.signal } } as never,
      )
      const askShow = async (name: string) => {
        const ans = await answerExtensions(
          { command: 'show', params: { category: 'plugin', name } } as never,
          extScope.context,
        )
        return 'ok' in ans ? ans.ok : `FAILED: ${callFailureText('OmneExtensions', ans.failure)}`
      }

      // 1. Load a healthy sibling plugin first.
      const goodMade = await uploadPlugin(tree.clients.assets, tenant, 'good-neighbor', GOOD_PLUGIN)
      expect(goodMade.outcome).toBe('succeeded')
      await pollUntil(
        'good-neighbor to load',
        async () => pluginServer.states(tenantRef)?.get('good-neighbor')?.kind,
        kind => kind === 'loaded',
      )

      // 2. Each broken multi-member plugin fails as a whole (even its valid first data member is withdrawn)
      //    and names the offending member and field, while good-neighbor stays loaded and effective.
      for (const one of CASES) {
        const uploaded = await uploadPlugin(tree.clients.assets, tenant, one.name, {
          'plugin.json': JSON.stringify({
            schema: 1,
            name: one.name,
            summary: 'A multi-member plugin whose second member misfits at load.',
            server: {
              members: [
                {
                  point: 'request-context.prompt',
                  key: `${one.name}.note`,
                  data: {
                    kind: 'variable',
                    name: `${one.name}.note`,
                    value: 'Should be withdrawn whole.',
                    source: { owner: 'plugin', name: one.name, revision: '1', digest: 'd1' },
                  },
                },
                {
                  point: 'canvas.kinds',
                  key: `${one.name}.card`,
                  module: 'kind.js',
                  export: 'kind',
                },
              ],
            },
          }),
          'kind.js': one.code,
        })
        expect(uploaded.outcome).toBe('succeeded')

        const failedState = await pollUntil(
          `${one.name} to fail loading`,
          async () => pluginServer.states(tenantRef)?.get(one.name),
          state => state !== undefined && state.kind !== 'loading',
        )
        expect(failedState?.kind, one.name).toBe('failed')
        const reason = failedState?.kind === 'failed' ? failedState.reason : ''
        expect(reason, one.name).toContain(`member 2 (canvas.kinds ${one.name}.card)`)
        expect(reason, one.name).toContain(one.expectedFieldOrReason)

        // Whole-plugin withdrawal: member 1 (request-context.prompt) was never left on the registry!
        const promptEntries = list(
          dynamis.registry(),
          'request-context.prompt',
          `${one.name}.note`,
          scope,
        )
        expect(promptEntries.kind).toBe('read')
        if (promptEntries.kind === 'read') {
          expect(promptEntries.items, `${one.name} left nothing on member 1`).toEqual([])
        }

        // Agent reads back member + field via OmneExtensions show.
        const shown = await askShow(one.name)
        expect(shown).toContain(`member 2 (canvas.kinds ${one.name}.card)`)
        expect(shown).toContain(one.expectedFieldOrReason)

        // Sibling plugin remains loaded and effective.
        expect(pluginServer.states(tenantRef)?.get('good-neighbor')?.kind).toBe('loaded')
        const goodEntries = list(dynamis.registry(), 'canvas.kinds', 'good-neighbor.card', scope)
        expect(goodEntries.kind === 'read' && goodEntries.items.length).toBe(1)
      }

      controller.abort()
    })
    expect(exitCode).toBe(0)
  },
)
