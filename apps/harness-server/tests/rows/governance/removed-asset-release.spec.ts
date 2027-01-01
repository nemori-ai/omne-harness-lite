// @module-tag slow
// AS-02: what was set for an asset goes with the holding that is removed; the same name made again has none of it.
import type { TenantId } from '@omne-harness/legal-identity'
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf, type ProtocolClients } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'

type Assets = ProtocolClients['assets']
type Owner = Parameters<Assets['describe-setting']>[0]['owner']
type Given = Parameters<Assets['set-setting']>[0]['value']

const shops = (summary: string) => ({
  'plugin.json': JSON.stringify({
    schema: 1,
    name: 'shops',
    summary,
    server: {
      members: [
        {
          point: 'mcp.endpoints',
          key: 'tea',
          data: { name: 'tea', transport: 'streamable-http', auth: 'static' },
        },
      ],
    },
  }),
})

function settingsOf(assets: Assets, tenant: TenantId) {
  let made = 0
  const operation = () => `op-${String((made += 1))}`
  const list = async (scope: Parameters<Assets['list-settings']>[0]['scope']) => {
    const read = await assets['list-settings']({ tenant, scope, after: null, limit: 100 })
    if (read.outcome !== 'succeeded') throw new Error(JSON.stringify(read))
    return read.body.items
  }
  const read = async (owner: Owner, item: string) => {
    const told = await assets['describe-setting']({ tenant, owner, item })
    if (told.outcome !== 'succeeded') throw new Error(JSON.stringify(told))
    return told.body.item
  }
  return {
    brought: async () =>
      (await list({ kind: 'independent' })).filter(
        ({ owner }) => owner.kind === 'independent' && owner.providerId.startsWith('plugin:'),
      ),
    read,
    own: async (owner: Owner, item: string) => (await read(owner, item)).own,
    async set(owner: Owner, item: string, value: Given) {
      const { revision } = await read(owner, item)
      const done = await assets['set-setting']({
        tenant,
        owner,
        item,
        operation: operation(),
        expectedRevision: revision,
        value,
      })
      expect(done.outcome, JSON.stringify(done)).toBe('succeeded')
    },
    async holdingOf(category: string, name: string) {
      const listed = await assets['list-assets']({ tenant, category, after: null, limit: 100 })
      if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
      const held = listed.body.items.find(each => each.name === name)
      if (held === undefined) throw new Error(`${category}/${name} is not held`)
      return held.holding
    },
    async enable(holding: string, enabled: boolean) {
      const done = await assets['set-asset-enabled']({
        tenant,
        operation: operation(),
        holding,
        enabled,
      })
      expect(done.outcome, JSON.stringify(done)).toBe('succeeded')
    },
    async remove(holding: string) {
      const done = await assets['remove-asset']({ tenant, operation: operation(), holding })
      expect(done.outcome, JSON.stringify(done)).toBe('succeeded')
    },
    operation,
  }
}

const text = (value: string) => ({ kind: 'string', value })
const endpointBody = (name: string) => ({
  kind: 'object',
  entries: Object.entries({ name, transport: 'streamable-http', auth: 'static' }).map(
    ([key, value]) => ({ key, value: text(value) }),
  ),
})

const TIMEOUT: Owner = {
  kind: 'independent',
  providerId: 'plugin:shops',
  definitionId: 'mcp:tea',
}

const PLUGIN: Owner = { kind: 'asset', category: 'plugin', name: 'shops' }
const MAIL: Owner = { kind: 'asset', category: 'mcp', name: 'mail' }
const SET = { kind: 'set', value: { kind: 'number', lexeme: '4321' } }
const FOUR: Given = { kind: 'ordinary', value: { kind: 'number', lexeme: '4321' } }

it(
  'what was set for a plugin and for an endpoint stays while it is disabled or moved to another version, goes when it is removed, and is not there for the same name made again (AS-02)',
  { timeout: 480_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
      const tenant = tenantOf(savedTenant(tree.home))
      const { assets } = tree.clients
      const at = settingsOf(assets, tenant)
      const broughtThere = (there: boolean) =>
        expect.poll(async () => (await at.brought()).length > 0, { timeout: 60_000 }).toBe(there)
      const putShops = async (summary: string) => {
        const put = await uploadPlugin(assets, tenant, 'shops', shops(summary), at.operation())
        expect(put.outcome, JSON.stringify(put)).toBe('succeeded')
        await broughtThere(true)
      }
      const kept = async () => {
        expect(await at.own(TIMEOUT, 'connect-timeout')).toEqual(SET)
        expect(await at.own(PLUGIN, 'mcp-tea-credential')).toBe('available')
      }

      await putShops('Brings the endpoint of a shop.')
      await at.set(TIMEOUT, 'connect-timeout', FOUR)
      await at.set(PLUGIN, 'mcp-tea-credential', { kind: 'secret', secret: 'tok-shops' })
      await kept()
      const first = await at.holdingOf('plugin', 'shops')
      await at.enable(first, false)
      await kept()
      await at.enable(first, true)
      await putShops('Brings the endpoint of a shop, told in other words.')
      expect(await at.holdingOf('plugin', 'shops')).toBe(first)
      await kept()

      await at.remove(first)
      expect(await at.brought()).toEqual([])
      await putShops('Brings the endpoint of a shop.')
      expect(await at.holdingOf('plugin', 'shops')).not.toBe(first)
      expect(await at.own(TIMEOUT, 'connect-timeout')).toEqual({ kind: 'unset' })
      expect(await at.own(PLUGIN, 'mcp-tea-credential')).toBe('unset')
      await at.set(TIMEOUT, 'connect-timeout', FOUR)
      expect(await at.own(TIMEOUT, 'connect-timeout')).toEqual(SET)

      const putMail = async () => {
        const body = endpointBody('mail')
        const made = { tenant, operation: at.operation(), category: 'mcp', name: 'mail', body }
        const put = await assets['create-asset'](made as never)
        expect(put.outcome, JSON.stringify(put)).toBe('succeeded')
      }
      await putMail()
      await at.set(MAIL, 'credential', { kind: 'secret', secret: 'tok-mail' })
      expect(await at.own(MAIL, 'credential')).toBe('available')
      await at.remove(await at.holdingOf('mcp', 'mail'))
      await putMail()
      expect(await at.own(MAIL, 'credential')).toBe('unset')
    })
    expect(exitCode).toBe(0)
  },
)
