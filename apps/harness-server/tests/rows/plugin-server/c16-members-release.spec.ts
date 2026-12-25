// @module-tag slow
// C16: an endpoint and a converter a plugin puts reach the readers of their categories, for its tenant alone.
import { afterEach, expect, it } from 'vitest'
import { accountCodec, organizationCodec, tenant as mint } from '@omne-harness/legal-identity'
import type { ActionDiscovery, EndpointRef, Millis } from '@omne-harness/mcp-contract'
import type { AdoptionView } from '@omne-harness/mcp-contract/provider'
import { mcpActionDiscoveryKey, mcpAdoptionViewKey } from '@omne-harness/mcp-cordis-contract/cordis'
import type { ConverterDefinitions } from '@omne-harness/media-contract'
import { mediaConverterDefinitionsKey } from '@omne-harness/media-cordis-contract/cordis'
import { loginAccess } from '../../model/public-stream-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'
import { settled } from '../../support/tools-flow.ts'
import { testPeer, type TestPeer } from '../mcp/peer.ts'
import { nameConverters } from '../media-converters/named.ts'

const peers: TestPeer[] = []
afterEach(async () => {
  await Promise.all(peers.splice(0).map(peer => peer.close()))
})

const MEMBERS = [
  {
    point: 'mcp.endpoints',
    key: 'notes',
    data: { name: 'notes', transport: 'streamable-http', auth: 'none' },
  },
  {
    point: 'media.converters',
    key: 'markdown-reader',
    data: {
      kind: 'text-markdown',
      engine: 'pdf.extract-text',
      parameters: {},
      egress: { kind: 'in-process' },
    },
  },
]
const manifest = JSON.stringify({
  schema: 1,
  name: 'tidy',
  summary: 'An endpoint and a converter.',
  server: { members: MEMBERS },
})
const ref = { name: 'notes', holding: 'plugin:tidy/notes' } as unknown as EndpointRef
const owner = { kind: 'independent', providerId: 'plugin:tidy', definitionId: 'mcp:notes' } as const

function otherTenant() {
  const organization = organizationCodec.parse('org_0123456789abcdefghjkmnpqrz')
  const account = accountCodec.parse('acc_0123456789abcdefghjkmnpqrz')
  if (!organization.ok || !account.ok) throw new TypeError('bad tenant sample')
  return mint(organization.value, account.value)
}

it(
  "a plugin's endpoint takes its address from the plugin's settings, connects and lists its actions; its converter is used once the tenant names it; another tenant has neither",
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const peer = await testPeer([{ name: 'echo', description: 'Echoes the text.', answer: 'echo' }])
    peers.push(peer)
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenant = tenantOf(savedTenant(tree.home))
      const { assets } = tree.clients
      const made = await uploadPlugin(assets, tenant, 'tidy', { 'plugin.json': manifest })
      expect(made.outcome, JSON.stringify(made)).toBe('succeeded')

      const target = await settled(
        tree,
        "the address of the plugin's endpoint to be a setting of the plugin",
        () => assets['describe-setting']({ tenant, owner, item: 'target' }),
        read => read.outcome === 'succeeded',
      )
      if (target.outcome !== 'succeeded') throw new Error(JSON.stringify(target))
      const written = await assets['set-setting']({
        tenant,
        owner,
        item: 'target',
        operation: 'notes-target',
        expectedRevision: target.body.item.revision,
        value: { kind: 'ordinary', value: { kind: 'string', value: peer.target } as never },
      })
      expect(written).toMatchObject({ outcome: 'succeeded' })

      const login = await loginAccess(tree)
      const discovery = tree.scope.get(mcpActionDiscoveryKey) as ActionDiscovery<unknown>
      const refreshed = await settled(
        tree,
        "the plugin's endpoint to connect and publish its actions",
        () => discovery.refresh(login, { ref, connectBound: 10_000 as Millis }),
        answer => 'ok' in answer && answer.ok.kind === 'published',
      )
      expect(refreshed).toMatchObject({ ok: { kind: 'published' } })
      const listed = await discovery.current(login, ref)
      expect(JSON.stringify(listed)).toContain('echo')

      const adoption = tree.scope.get(mcpAdoptionViewKey) as AdoptionView<unknown, unknown>
      const elsewhere = { principal: null, tenant: otherTenant() }
      expect(await adoption.endpoint(elsewhere, ref)).toEqual({ ok: 'not-adopted' })

      const converters = tree.scope.get(mediaConverterDefinitionsKey) as ConverterDefinitions
      const unnamed = await converters.resolve({ tenant, mediaType: 'text/markdown' })
      expect(unnamed, 'installed and not named').toEqual({ ok: { kind: 'none' } })
      await nameConverters(tree, tenant, { 'text-markdown': 'markdown-reader' })
      const mine = await converters.resolve({ tenant, mediaType: 'text/markdown' })
      expect(mine).toMatchObject({ ok: { kind: 'resolved', engine: 'pdf.extract-text' } })
      const theirs = await converters.resolve({ tenant: otherTenant(), mediaType: 'text/markdown' })
      expect(theirs).not.toMatchObject({ ok: { kind: 'resolved' } })
    })
    expect(exitCode).toBe(0)
  },
)
