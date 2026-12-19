// @module-tag slow
// C602: the credential a plugin declares for the outbound port is its secret setting, and enabling it says the hosts.
import { capabilityId } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { AssetCategoriesService } from '@omne-harness/assets-cordis-contract/cordis'
import { expect, it } from 'vitest'
import type { CliRun } from '../../r9/support.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'

const NAME = 'feeds'
const VALUE = 'tok-0d1e5c7a-feeds'
const MANIFEST = JSON.stringify({
  schema: 1,
  name: NAME,
  summary: 'Reads a feed.',
  server: {
    members: [],
    outbound: {
      hosts: ['127.0.0.1:1'],
      credentials: [
        { name: 'token', title: 'Feed token', header: 'authorization', format: 'Bearer {}' },
      ],
    },
  },
})

const bodyOf = (run: CliRun): Record<string, unknown> =>
  (run.result?.['body'] ?? {}) as Record<string, unknown>
const tokenOf = (run: CliRun) =>
  (bodyOf(run)['items'] as readonly Record<string, unknown>[]).find(
    item => item['item'] === 'token',
  )
const tokenView = (own: string) => ({
  owner: { kind: 'asset', category: 'plugin', name: NAME },
  item: 'token',
  revision: '0',
  declaration: {
    title: 'Feed token',
    purpose: '这份 plugin 向外发请求时带的凭据，放进请求头 authorization。',
    appliesAt: '下一次读到这一项时起生效。',
    clearEffect: '这一层不再提供这份凭据。',
    group: {
      id: 'credentials',
      title: '凭据',
      description: `plugin ${NAME} 向外发请求时由宿主放进请求头的凭据。`,
    },
  },
  kind: 'secret',
  own,
  official: 'unset',
  editable: { kind: 'yes' },
})

it(
  'a plugin that declares a credential for the outbound port has it as a secret setting a person sets from a pipe, and its impact says the hosts',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
      const alice = savedTenant(tree.home)
      const made = await uploadPlugin(tree.clients.assets, tenantOf(alice), NAME, {
        'plugin.json': MANIFEST,
      })
      expect(made.outcome, JSON.stringify(made)).toBe('succeeded')

      const listed = await tree.cli(['setting', 'list', `plugin:${NAME}`])
      expect(listed.status, listed.stderr).toBe(0)
      expect(tokenOf(listed)).toEqual(tokenView('unset'))

      const set = await tree.cli(['setting', 'set', `plugin:${NAME}`, 'token'], VALUE)
      expect(set.status, set.stderr).toBe(0)
      const again = await tree.cli(['setting', 'list', `plugin:${NAME}`])
      expect(again.status, again.stderr).toBe(0)
      expect(tokenOf(again)).toEqual(tokenView('available'))
      for (const run of [set, again]) expect(`${run.stdout}${run.stderr}`).not.toContain(VALUE)

      const categories = tree.scope.get(assetCategoriesKey) as AssetCategoriesService
      const effect = categories.view.effectOf('plugin', alice)
      const capability = capabilityId('plugin', NAME)
      if (!capability.ok) throw new Error(capability.rejected)
      const told = await effect?.impact.of({
        tenant: alice,
        capability: capability.id,
        change: 'enable',
      })
      expect(told).toEqual({
        kind: 'changes',
        lines: [],
        loads: 'nothing to load: the manifest writes no member. Reaches out to: 127.0.0.1:1.',
        code: [],
        advice: 'Steps only a person can do: secrets to set on the settings page (token).',
      })
    })
    expect(exitCode).toBe(0)
  },
)
