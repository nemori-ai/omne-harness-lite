// An endpoint a plugin put is governed and keyed by the plugin the tenant holds, never by an endpoint asset of the same name.
import { describe, expect, it } from 'vitest'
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
  endpointGovernance,
  governanceOfEndpoint,
  placedHolding,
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
const HELD_DOCS = { name: 'docs', holding: 'held-docs' }
const PLACED_DOCS = 'plugin:platform@held-1/docs'
const refOf = (name: string, holding: string) => ({ name, holding }) as unknown as EndpointRef

it('reads the plugin and the key out of the holding of a placed endpoint, and nothing out of any other holding', () => {
  expect(placedOf('plugin:platform/docs')).toEqual({ plugin: 'platform', key: 'docs' })
  expect(placedOf('plugin:platform/a/b')).toEqual({ plugin: 'platform', key: 'a/b' })
  const ofTenant = { plugin: 'platform', held: 'held-1', key: 'a@b/c' }
  expect(placedOf(placedHolding(ofTenant))).toEqual(ofTenant)
  expect(placedHolding({ plugin: 'platform', key: 'docs' })).toBe('plugin:platform/docs')
  expect([
    placedOf('plugin:platform@/docs'),
    placedOf('plugin:@held-1/docs'),
    placedOf('held-docs'),
    placedOf('plugin:platform'),
    placedOf('plugin:platform/'),
    placedOf('plugin:/docs'),
    placedOf('mcp:platform/docs'),
  ]).toEqual(Array.from({ length: 7 }, () => undefined))
})

describe('what the actions of an endpoint are governed by', () => {
  const divided = {
    gates: [
      { id: 'query', title: '查菜单', actions: ['menu'] },
      { id: 'invoke', title: '下单', ceiling: 'ask' },
    ],
  } as const
  const told = (holding: string, definition: Parameters<typeof governanceOfEndpoint>[1]) => {
    const { capability, gates, gateOf } = governanceOfEndpoint(refOf('docs', holding), definition, {
      kind: 'absent',
    })
    return { capability, gates, menu: gateOf('menu'), later: gateOf('added-later') }
  }

  it('undivided: one gate, of the plugin for a placed one and of itself for a held one', () => {
    expect(told('plugin:platform/docs', {})).toEqual({
      capability: { category: 'plugin', name: 'platform' },
      gates: [{ id: 'mcp-docs-invoke', title: 'docs：调用这个接入点的动作', default: 'ask' }],
      menu: 'mcp-docs-invoke',
      later: 'mcp-docs-invoke',
    })
    expect(told('held-docs', {})).toEqual({
      capability: { category: 'mcp', name: 'docs' },
      gates: [{ id: 'invoke', title: '调用这个接入点的动作', default: 'ask' }],
      menu: 'invoke',
      later: 'invoke',
    })
  })

  it('divided: each named action under its gate, the rest and what comes later under invoke with its ceiling', () => {
    expect(told('plugin:platform/docs', divided)).toEqual({
      capability: { category: 'plugin', name: 'platform' },
      gates: [
        { id: 'mcp-docs-invoke', title: 'docs：下单', default: 'ask', ceiling: 'ask' },
        { id: 'mcp-docs-query', title: 'docs：查菜单', default: 'ask' },
      ],
      menu: 'mcp-docs-query',
      later: 'mcp-docs-invoke',
    })
    expect(told('held-docs', divided)).toMatchObject({ menu: 'query', later: 'invoke' })
  })

  it('an adoption that cannot be read, an endpoint not adopted and a body that is none are unknown', async () => {
    const access = { principal: null, tenant: home }
    const asked = (answer: unknown) =>
      endpointGovernance(() => ({ endpoint: async () => answer }) as never)(
        access,
        refOf('docs', 'held-docs'),
      )
    const unknown = { failure: 'unknown' }
    expect(await asked(unknown)).toEqual(unknown)
    expect(await asked({ ok: 'not-adopted' })).toEqual(unknown)
    expect(await asked({ ok: { body: { kind: 'null' } } })).toEqual(unknown)
    expect(await endpointGovernance(() => undefined)(access, refOf('docs', 'held-docs'))).toEqual(
      unknown,
    )
  })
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
    JSON.stringify(credentialKey(home, HELD_DOCS)),
    key('plugin:platform/docs'),
    key(PLACED_DOCS),
    key('plugin:platform@held-2/docs'),
    key('plugin:platform/mail'),
    key('plugin:other/docs'),
    key('plugin:platform/docs', 'client-secret'),
    JSON.stringify(placedSecretKey(tenantOf('t'), 'plugin:platform/docs', 'credential')),
  ])
  expect(kept.size).toBe(8)
  expect(placedSecretKey(home, 'held-docs', 'credential')).toBeUndefined()
})

it('a static credential is taken from where the endpoint keeps it: under the plugin for a placed one, under its own settings for a held one', async () => {
  const secrets = new Map<string, string>([
    [JSON.stringify(placedSecretKey(home, PLACED_DOCS, 'credential')), 'placed-secret'],
    [JSON.stringify(credentialKey(home, HELD_DOCS)), 'held-secret'],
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
    await got.ok.authorize(headers, new Map())
    return headers.get('authorization')
  }
  expect(await sent(PLACED_DOCS)).toBe('Bearer placed-secret')
  expect(await sent('held-docs')).toBe('Bearer held-secret')
  expect(await sent('plugin:platform@held-2/docs')).toEqual({ failure: 'missing' })
  expect(await sent('held-docs-again')).toEqual({ failure: 'missing' })
  expect(new Set(asked).size).toBe(4)
})
