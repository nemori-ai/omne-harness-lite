// An endpoint a plugin put is governed and keyed by the plugin the tenant holds, never by an endpoint asset of the same name.
import { expect, it } from 'vitest'
import {
  accountCodec,
  organizationCodec,
  tenant,
  type TenantId,
} from '@omne-harness/legal-identity'
import type { ConnectionTarget, EndpointHolding, EndpointRef } from '@omne-harness/mcp-contract'
import { parseSecretText, type SecretBindingKey } from '@omne-harness/settings'
import {
  credentialBinding,
  credentialKey,
  createCredentialUse,
} from '../../../src/rows/mcp/credential.ts'
import {
  placedGovernance,
  placedOf,
  placedSecretKey,
} from '../../../src/rows/mcp/placed-governed.ts'

function tenantOf(last: string): TenantId {
  const organization = organizationCodec.parse(`org_0123456789abcdefghjkmnpqr${last}`)
  const account = accountCodec.parse(`acc_0123456789abcdefghjkmnpqr${last}`)
  if (!organization.ok || !account.ok) throw new TypeError('bad tenant sample')
  return tenant(organization.value, account.value)
}
const home = tenantOf('s')
const refOf = (name: string, holding: string) => ({ name, holding }) as unknown as EndpointRef

it('reads the plugin and the key out of the holding of a placed endpoint, and nothing out of any other holding', () => {
  expect(placedOf('plugin:platform/docs')).toEqual({ plugin: 'platform', key: 'docs' })
  expect(placedOf('plugin:platform/a/b')).toEqual({ plugin: 'platform', key: 'a/b' })
  expect([
    placedOf('held-docs'),
    placedOf('plugin:platform'),
    placedOf('plugin:platform/'),
    placedOf('plugin:/docs'),
    placedOf('mcp:platform/docs'),
  ]).toEqual([undefined, undefined, undefined, undefined, undefined])
})

it('a placed endpoint is governed by the plugin, through the gate of its member; a held one names no governance', () => {
  expect(placedGovernance(refOf('docs', 'plugin:platform/docs'))).toEqual({
    capability: { category: 'plugin', name: 'platform' },
    gate: { id: 'mcp-docs-invoke', title: 'docs：调用这个接入点的动作' },
  })
  expect(placedGovernance(refOf('docs', 'held-docs'))).toBeUndefined()
})

it('the secrets of a placed endpoint are kept under the plugin: apart from an endpoint asset of the same name, from another member and from another plugin', () => {
  const key = (holding: string, item = 'credential') =>
    JSON.stringify(placedSecretKey(home, holding, item))
  expect(placedSecretKey(home, 'plugin:platform/docs', 'credential')).toEqual({
    scope: { layer: 'tenant', tenant: home },
    target: {
      owner: 'setting',
      key: JSON.stringify(['plugin.tool-gates', 'plugin.platform', 'mcp-docs-credential']),
    },
    purpose: 'setting',
  })
  const kept = new Set([
    JSON.stringify(credentialKey(home, 'docs')),
    key('plugin:platform/docs'),
    key('plugin:platform/mail'),
    key('plugin:other/docs'),
    key('plugin:platform/docs', 'client-secret'),
    JSON.stringify(placedSecretKey(tenantOf('t'), 'plugin:platform/docs', 'credential')),
  ])
  expect(kept.size).toBe(6)
  expect(placedSecretKey(home, 'held-docs', 'credential')).toBeUndefined()
})

it('a static credential is taken from where the endpoint keeps it: under the plugin for a placed one, under its own settings for a held one', async () => {
  const secrets = new Map<string, string>([
    [JSON.stringify(placedSecretKey(home, 'plugin:platform/docs', 'credential')), 'placed-secret'],
    [JSON.stringify(credentialKey(home, 'docs')), 'held-secret'],
  ])
  const asked: string[] = []
  const custody = {
    use(key: SecretBindingKey) {
      asked.push(key.target.key)
      const found = secrets.get(JSON.stringify(key))
      if (found === undefined) return 'missing' as const
      const secret = parseSecretText(found)
      if (!secret.ok) throw new TypeError('bad secret sample')
      return { kind: 'secret', value: secret.value } as const
    },
  }
  const port = createCredentialUse(
    () => custody,
    undefined,
    (tenant, holding) => placedSecretKey(tenant, holding, 'credential'),
  )
  const purpose = {
    kind: 'http-authorization',
    target: 'https://peer.example/mcp' as ConnectionTarget,
  } as const
  const access = { principal: null, tenant: home }
  const sent = async (holding: string) => {
    const binding = credentialBinding(holding, 'docs')
    if (binding === undefined) throw new TypeError('no binding')
    const got = await port.acquire(access, holding as EndpointHolding, purpose, binding)
    if (!('ok' in got)) return got
    const headers = new Headers()
    await got.ok.authorize(headers)
    return headers.get('authorization')
  }
  expect(await sent('plugin:platform/docs')).toBe('Bearer placed-secret')
  expect(await sent('held-docs')).toBe('Bearer held-secret')
  expect(await sent('plugin:other/docs')).toEqual({ failure: 'missing' })
  expect(asked).toEqual([
    JSON.stringify(['plugin.tool-gates', 'plugin.platform', 'mcp-docs-credential']),
    JSON.stringify(['mcp.endpoint-gates', 'mcp.docs', 'credential']),
    JSON.stringify(['plugin.tool-gates', 'plugin.other', 'mcp-docs-credential']),
  ])
})
