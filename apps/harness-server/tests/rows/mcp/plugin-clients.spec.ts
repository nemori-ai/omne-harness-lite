import { readFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import {
  accountCodec,
  organizationCodec,
  tenant,
  type TenantId,
} from '@omne-harness/legal-identity'
import type { EndpointHolding, EndpointName } from '@omne-harness/mcp-contract'
import type { GrantKey } from '@omne-harness/mcp-contract/provider'
import { oauthClientItems } from '@omne-harness/plugin-host-local'
import { placedSecretKey, pluginItemKey } from '../../../src/rows/mcp/placed-governed.ts'
import {
  configuredSecretOf,
  placedHeldOf,
  sharedClientsOf,
} from '../../../src/rows/mcp/plugin-clients.ts'
import { settingsSecretCustodyKey } from '../../../src/rows/secret-custody/index.ts'
import { tenantAssetsKey } from '../../../src/rows/tenant-assets/service.ts'

/** The held body of the first-party plugin, read the way the assets store keeps it: a JSON tree. */
const manifest = (() => {
  const text = readFileSync(
    new URL(
      '../../../../../packages/plugin/plugin-host-local/skills/connect-service/plugins/google-workspace/plugin.json',
      import.meta.url,
    ),
    'utf8',
  )
  const read = readJsonText(text, {
    maxBytes: 1 << 20,
    maxDepth: 16,
    maxItems: 256,
    maxMembers: 256,
    maxStringLength: 8192,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('fixture: the plugin manifest is not JSON')
  return read.value
})()

function tenantOf(last: string): TenantId {
  const organization = organizationCodec.parse(`org_0123456789abcdefghjkmnpqr${last}`)
  const account = accountCodec.parse(`acc_0123456789abcdefghjkmnpqr${last}`)
  if (!organization.ok || !account.ok) throw new TypeError('bad tenant sample')
  return tenant(organization.value, account.value)
}

const home = tenantOf('s')
const other = tenantOf('t')
const HELD = 'held-1'
const PLACED = `plugin:google-workspace@${HELD}/gmail`
const grant = (holding: string, at: TenantId = home): GrantKey => ({
  tenant: at,
  holding: holding as EndpointHolding,
  endpoint: 'gmail' as EndpointName,
})
const client = oauthClientItems(1)
const pluginItem = (at: TenantId, item: string) =>
  JSON.stringify(pluginItemKey(at, { plugin: 'google-workspace', held: HELD }, item))

type Body = unknown | 'absent' | 'unreadable'

/** The two services the row reads: the tenant's held plugin and the secret custody, keyed by the exact binding key. */
function worldOf(
  body: Body,
  secrets: ReadonlyMap<string, string> = new Map(),
  custodyDown = false,
) {
  const opened: unknown[] = []
  const custody = {
    use: (key: unknown) => {
      if (custodyDown) throw new Error('custody down')
      const value = secrets.get(JSON.stringify(key))
      return value === undefined ? 'missing' : { value }
    },
  }
  const assets = {
    open: async (ref: unknown) => {
      opened.push(ref)
      return {
        readHeldCapability: async () =>
          body === 'absent'
            ? { kind: 'absent' }
            : body === 'unreadable'
              ? { kind: 'unavailable' }
              : { kind: 'holding', holding: { holdingRef: HELD }, selected: { body } },
      }
    },
  }
  const ctx = {
    get: (key: unknown) =>
      key === settingsSecretCustodyKey ? custody : key === tenantAssetsKey ? assets : undefined,
  } as unknown as Context
  return { ctx, opened }
}

const set = (entries: readonly (readonly [string, string])[]) => new Map(entries)

describe('the OAuth clients a plugin brings for the endpoints it places', () => {
  it('give the issuer with the identifier and secret the tenant set on the plugin', async () => {
    const { ctx } = worldOf(
      manifest,
      set([
        [pluginItem(home, client.id), 'cid'],
        [pluginItem(home, client.secret), 'csecret'],
      ]),
    )
    expect(await sharedClientsOf(ctx, grant(PLACED))).toEqual({
      ok: [{ issuer: 'https://accounts.google.com', clientId: 'cid', secret: 'csecret' }],
    })
  })

  it('leave out a client without an identifier, and give one without a secret as a public client', async () => {
    expect(await sharedClientsOf(worldOf(manifest).ctx, grant(PLACED))).toEqual({ ok: [] })
    const { ctx } = worldOf(manifest, set([[pluginItem(home, client.id), 'cid']]))
    expect(await sharedClientsOf(ctx, grant(PLACED))).toEqual({
      ok: [{ issuer: 'https://accounts.google.com', clientId: 'cid' }],
    })
  })

  it('read only what the tenant of the grant set: another tenant’s values are not used', async () => {
    const { ctx } = worldOf(manifest, set([[pluginItem(other, client.id), 'theirs']]))
    expect(await sharedClientsOf(ctx, grant(PLACED))).toEqual({ ok: [] })
  })

  it('are none for an endpoint no plugin placed, or a plugin the tenant does not hold', async () => {
    const unplaced = worldOf(manifest, set([[pluginItem(home, client.id), 'cid']]))
    expect(await sharedClientsOf(unplaced.ctx, grant('tenant/gmail'))).toEqual({ ok: [] })
    expect(unplaced.opened).toEqual([])
    expect(await sharedClientsOf(worldOf('absent').ctx, grant(PLACED))).toEqual({ ok: [] })
    const removed = grant('plugin:google-workspace@held-0/gmail')
    expect(await sharedClientsOf(unplaced.ctx, removed)).toEqual({ ok: [] })
  })

  it('are unavailable, not none, when the plugin or the custody cannot be read', async () => {
    expect(await sharedClientsOf(worldOf('unreadable').ctx, grant(PLACED))).toEqual({
      failure: 'unavailable',
    })
    expect(await sharedClientsOf(worldOf(manifest, new Map(), true).ctx, grant(PLACED))).toEqual({
      failure: 'unavailable',
    })
  })
})

describe('the secret of a configured client', () => {
  const own = JSON.stringify(placedSecretKey(home, PLACED, 'client-secret'))

  it('is the endpoint’s own when it has one, else the plugin’s for that client identifier', async () => {
    const both = worldOf(
      manifest,
      set([
        [own, 'mine'],
        [pluginItem(home, client.id), 'cid'],
        [pluginItem(home, client.secret), 'shared'],
      ]),
    )
    expect(await configuredSecretOf(both.ctx)(grant(PLACED), 'cid')).toEqual({ ok: 'mine' })
    const plugin = worldOf(
      manifest,
      set([
        [pluginItem(home, client.id), 'cid'],
        [pluginItem(home, client.secret), 'shared'],
      ]),
    )
    expect(await configuredSecretOf(plugin.ctx)(grant(PLACED), 'cid')).toEqual({ ok: 'shared' })
    expect(await configuredSecretOf(plugin.ctx)(grant(PLACED), 'another')).toEqual({ ok: 'absent' })
  })

  it('is unavailable when the custody cannot be read', async () => {
    const down = worldOf(manifest, new Map(), true)
    expect(await configuredSecretOf(down.ctx)(grant(PLACED), 'cid')).toEqual({
      failure: 'unavailable',
    })
  })
})

describe('whether a plugin still places an endpoint', () => {
  it('is yes while the held plugin has the member, no once it does not or is not held', async () => {
    expect(await placedHeldOf(worldOf(manifest).ctx)(home, PLACED)).toEqual({ ok: true })
    expect(
      await placedHeldOf(worldOf(manifest).ctx)(
        home,
        `plugin:google-workspace@${HELD}/no-such-member`,
      ),
    ).toEqual({ ok: false })
    expect(await placedHeldOf(worldOf('absent').ctx)(home, PLACED)).toEqual({ ok: false })
    const removed = 'plugin:google-workspace@held-0/gmail'
    expect(await placedHeldOf(worldOf(manifest).ctx)(home, removed)).toEqual({ ok: false })
    expect(await placedHeldOf(worldOf(manifest).ctx)(home, 'tenant/gmail')).toEqual({ ok: false })
  })

  it('is unknown when the plugin cannot be read', async () => {
    expect(await placedHeldOf(worldOf('unreadable').ctx)(home, PLACED)).toEqual({
      failure: 'unknown',
    })
  })
})
