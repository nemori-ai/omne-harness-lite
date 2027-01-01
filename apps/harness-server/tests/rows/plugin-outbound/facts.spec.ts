import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  parseSecretText,
  type SecretBindingKey,
  type SecretCustodyManagement,
  type SecretCustodyUse,
  type SecretText,
  type SettingDefinitions,
} from '@omne-harness/settings'
import { GUEST_TOOL_GATES } from '@omne-harness/tool-host-local'
import { describe, expect, it } from 'vitest'
import { categoryCapabilityId } from '../../../src/entry/category-gates.ts'
import { releaseOutboundFacts } from '../../../src/rows/plugin-outbound/facts.ts'
import { tenantAssetSettingsKey } from '../../../src/rows/governance/tenant-settings-service.ts'
import { settingsSecretCustodyKey } from '../../../src/rows/secret-custody/index.ts'
import { tenantAssetsKey } from '../../../src/rows/tenant-assets/service.ts'
import { tenantSecretPorts } from '../../../src/rows/settings/index.ts'
import { tenantSecretItems, type DeclaredAsset } from '../../../src/rows/settings/tenant-secrets.ts'

const TENANT_TEXT =
  '{"organization":"org_abcdefghjkmnpqrstvwxyz2345","account":"acc_aaaaaaaaaaaaaaaaaaaaaaaaaa"}'
const parsed = tenantCodec.parse(TENANT_TEXT)
if (!parsed.ok) throw new Error('the tenant of the test does not parse')
const TENANT = parsed.value

const HOLDING = {
  providerId: GUEST_TOOL_GATES.ownerId,
  definitionId: categoryCapabilityId('plugin', 'courier'),
}
const definition: SettingDefinitions = {
  ...HOLDING,
  version: '1',
  groups: [{ id: 'outbound', parentId: null, title: 'O', description: 'O', order: 0 }],
  items: [
    {
      id: 'token',
      groupId: 'outbound',
      category: 'binding',
      presentation: {
        title: 'T',
        description: 'D',
        impact: 'I',
        clear: 'C',
        adoption: 'next-read',
      },
      valueSchema: { type: 'string', minLength: 1 },
      default: { kind: 'absent' },
      merge: 'override',
      sensitivity: 'secret',
    },
  ],
}
const held: DeclaredAsset = {
  ref: {
    asset: { category: 'plugin', name: 'courier' },
    holding: HOLDING,
  },
  holdingRef: 'held-courier',
  definition,
}

function custodyOf() {
  const kept = new Map<string, SecretText>()
  const at = (key: SecretBindingKey) => JSON.stringify(key)
  const custody = {
    bind: (key: SecretBindingKey, secret: SecretText) => (kept.set(at(key), secret), 'written'),
    use: (key: SecretBindingKey) => {
      const value = kept.get(at(key))
      return value === undefined ? 'missing' : { kind: 'secret', value }
    },
  } as unknown as SecretCustodyManagement & SecretCustodyUse
  return custody
}

describe('the secret of a credential, as the port reads it', () => {
  it('is the one the settings entry wrote for the holding of the plugin; the plugin removed and held again has none', async () => {
    const custody = custodyOf()
    let now = held
    const services: Record<string, unknown> = {
      [tenantAssetSettingsKey]: {
        declared: async () => {
          throw new Error('one credential does not read every setting of the tenant')
        },
        declaredHolding: async () => now,
      },
      [settingsSecretCustodyKey]: custody,
      [tenantAssetsKey]: {
        open: async () => ({
          readHeldCapability: async ({ capability }: { capability: { name: string } }) =>
            capability.name === 'courier'
              ? { kind: 'holding', holding: { holdingRef: now.holdingRef }, selected: { body: {} } }
              : { kind: 'absent' },
        }),
      },
    }
    const ctx = {
      settingsSecretCustody: custody,
      get: (key: string) => services[key],
    } as unknown as Context
    const items = await tenantSecretItems({
      release: { snapshot: () => ({ revision: 0, definitions: [] }), holdings: () => [] },
      custody,
      ...tenantSecretPorts(ctx),
    })(TENANT, { category: 'plugin', name: 'courier' })
    const secret = parseSecretText('s3cret')
    if (items === 'unavailable' || !secret.ok) throw new Error('the fixture is wrong')
    const scope = { layer: 'tenant', tenant: TENANT } as const
    const item = { asset: { category: 'plugin', name: 'courier' }, itemId: 'token' }
    expect(items.set({ scope, item, secret: secret.value, at: null })).toBe('written')
    const facts = releaseOutboundFacts(ctx)
    expect(await facts.secret(TENANT_TEXT, 'courier', 'token')).toEqual({
      kind: 'value',
      value: 's3cret',
    })
    expect(await facts.secret(TENANT_TEXT, 'courier', 'other')).toEqual({ kind: 'missing' })
    expect(await facts.secret(TENANT_TEXT, 'parcel', 'token')).toEqual({ kind: 'missing' })
    now = { ...held, holdingRef: 'held-2' }
    expect(await facts.secret(TENANT_TEXT, 'courier', 'token')).toEqual({ kind: 'missing' })
  })

  it('is unavailable while the secret custody is not there', async () => {
    const ctx = { get: () => undefined } as unknown as Context
    expect(await releaseOutboundFacts(ctx).secret(TENANT_TEXT, 'courier', 'token')).toEqual({
      kind: 'unavailable',
      reason: 'the secret custody is not there now',
    })
  })
})
