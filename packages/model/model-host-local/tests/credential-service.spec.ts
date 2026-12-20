import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { access, accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import { checkCredentialPortConformance } from '@omne-harness/model-contract/conformance'
import type { CredentialTarget } from '@omne-harness/model-contract/conformance'
import { MODEL_SEND, type CredentialPort } from '@omne-harness/model-contract/provider'
import { ModelCredentialService } from '@omne-harness/model-cordis-contract/cordis'
import { parseSecretText, type SecretCustodyUse, type SecretScope } from '@omne-harness/settings'
import {
  UNPROTECTED,
  createSecretVault,
  type SecretVault,
} from '@omne-harness/settings-local/secrets'
import { afterAll, expect, it } from 'vitest'
import { serveModelCredential } from '../src/cordis.ts'
import { createSecretCredentialPort } from '../src/index.ts'
import { providerName, testKeyOf } from './support/credentials.ts'

const directories: string[] = []
afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true })
})

function vaultAt(label: string): SecretVault {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'model-cred-')))
  directories.push(directory)
  const created = createSecretVault({ keys: UNPROTECTED, path: join(directory, `${label}.json`) })
  if (created.kind !== 'open') throw new Error(`test vault: ${created.kind}`)
  return created.vault
}

function identity(suffix: string) {
  const account = accountCodec.parse(`acc_abcdefghjkmnpqrstvwxyz234${suffix}`)
  const organization = organizationCodec.parse(`org_abcdefghjkmnpqrstvwxyz234${suffix}`)
  if (!account.ok || !organization.ok) throw new Error('fixture identity')
  return tenant(organization.value, account.value)
}

function secretText(secret: string) {
  const parsed = parseSecretText(secret)
  if (!parsed.ok) throw new Error('invalid test secret')
  return parsed.value
}

const PROVIDER = providerName('suite-gateway')
const BARE = providerName('suite-local')
const ITEMS = ['apiKey', 'organization'] as const

function subject(label: string) {
  const vault = vaultAt(label)
  let unavailable = false
  const custody: Pick<SecretVault, 'describeMany'> & Pick<SecretCustodyUse, 'useMany'> = {
    describeMany: keys => (unavailable ? 'unavailable' : vault.describeMany(keys)),
    useMany: keys => (unavailable ? 'unavailable' : vault.useMany(keys)),
  }
  const keyOf = testKeyOf('suite-gateway')
  const port = createSecretCredentialPort<string>({
    custody,
    providers: new Map([
      [PROVIDER, { items: ITEMS, official: true, keyOf }],
      [BARE, { items: [], official: true, keyOf: testKeyOf('suite-local') }],
    ]),
  })
  const keyOfTarget = (target: CredentialTarget) => {
    const scope: SecretScope = target.scope
    return keyOf(scope, target.item)
  }
  const same =
    (target: CredentialTarget) => (record: { key: { target: unknown; scope: unknown } }) =>
      JSON.stringify(record.key) === JSON.stringify(keyOfTarget(target))
  const relife = (target: CredentialTarget, life: 'revoked' | 'unreadable') =>
    vault.revise(bindings =>
      bindings.map(record =>
        same(target)(record) && (life === 'revoked' || record.life === 'active')
          ? { ...record, life }
          : record,
      ),
    )
  return {
    port,
    access: access('principal-a', identity('5')),
    otherAccess: access('principal-b', identity('6')),
    provider: PROVIDER,
    bareProvider: BARE,
    items: ITEMS,
    secrets: ['synthetic-key-value', 'synthetic-organization-value'] as const,
    rotatedSecret: 'synthetic-rotated-value',
    controls: {
      bind: (target: CredentialTarget, secret: string) => {
        vault.bind(keyOfTarget(target), secretText(secret), null)
      },
      unbind: (target: CredentialTarget) => {
        vault.unbind(keyOfTarget(target))
      },
      rotate: (target: CredentialTarget, secret: string) => {
        vault.bind(keyOfTarget(target), secretText(secret), null)
      },
      revoke: (target: CredentialTarget) => {
        relife(target, 'revoked')
      },
      markUnreadable: (target: CredentialTarget) => {
        relife(target, 'unreadable')
      },
      setUnavailable: (value: boolean) => {
        unavailable = value
      },
      close: () => vault.close(),
    },
    dispose: () => vault.close(),
  }
}

it('passes every credential conformance obligation over a real secret vault', async () => {
  let made = 0
  const report = await checkCredentialPortConformance({
    subject: () => subject(`suite-${(made += 1)}`),
  })
  expect(report.results.filter(result => result.status === 'fail')).toEqual([])
  expect(report.ok).toBe(true)
})

it('denies an unknown provider and another purpose without reading the vault', async () => {
  const { port, access: own } = subject('unknown')
  const unknown = providerName('elsewhere')
  expect(port.layerOf({ provider: unknown, official: true, access: own })).toEqual({
    failure: { kind: 'denied' },
  })
  expect(
    port.resolve({
      provider: unknown,
      layer: { layer: 'tenant' },
      purpose: MODEL_SEND,
      access: own,
    }),
  ).toEqual({ failure: { kind: 'denied' } })
})

it('answers unavailable when the custody cannot read the secrets', () => {
  const vault = vaultAt('race')
  const keyOf = testKeyOf('suite-gateway')
  const own = access('principal-a', identity('5'))
  const scope: SecretScope = { layer: 'tenant', tenant: own.tenant }
  for (const item of ITEMS) vault.bind(keyOf(scope, item), secretText(`synthetic-${item}`), null)
  const port = createSecretCredentialPort<string>({
    custody: { describeMany: keys => vault.describeMany(keys), useMany: () => 'unavailable' },
    providers: new Map([[PROVIDER, { items: ITEMS, official: true, keyOf }]]),
  })
  expect(
    port.resolve({
      provider: PROVIDER,
      layer: { layer: 'tenant' },
      purpose: MODEL_SEND,
      access: own,
    }),
  ).toEqual({ failure: { kind: 'unavailable' } })
})

it('reads the custody once per resolve and once per layerOf', () => {
  const vault = vaultAt('counts')
  const keyOf = testKeyOf('suite-gateway')
  const own = access('principal-a', identity('5'))
  const scope: SecretScope = { layer: 'tenant', tenant: own.tenant }
  for (const item of ITEMS) vault.bind(keyOf(scope, item), secretText(`synthetic-${item}`), null)
  let describes = 0
  let uses = 0
  const port = createSecretCredentialPort<string>({
    custody: {
      describeMany: keys => {
        describes += 1
        return vault.describeMany(keys)
      },
      useMany: keys => {
        uses += 1
        return vault.useMany(keys)
      },
    },
    providers: new Map([[PROVIDER, { items: ITEMS, official: true, keyOf }]]),
  })
  expect(
    port.resolve({
      provider: PROVIDER,
      layer: { layer: 'tenant' },
      purpose: MODEL_SEND,
      access: own,
    }),
  ).toEqual({
    ok: new Map([
      [ITEMS[0], 'synthetic-apiKey'],
      [ITEMS[1], 'synthetic-organization'],
    ]),
  })
  expect(uses).toBe(1)
  expect(describes).toBe(0)
  expect(port.layerOf({ provider: PROVIDER, official: false, access: own })).toEqual({
    ok: { layer: 'tenant' },
  })
  expect(describes).toBe(1)
})

it('does not read the official layer once the tenant holds an item', () => {
  const vault = vaultAt('tenant-only')
  const keyOf = testKeyOf('suite-gateway')
  const own = access('principal-a', identity('5'))
  const scope: SecretScope = { layer: 'tenant', tenant: own.tenant }
  for (const item of ITEMS) vault.bind(keyOf(scope, item), secretText(`synthetic-${item}`), null)
  const official = (key: Parameters<typeof vault.describe>[0]) => key.scope.layer === 'official'
  const port = createSecretCredentialPort<string>({
    custody: {
      describeMany: keys => (keys.some(official) ? 'unavailable' : vault.describeMany(keys)),
      useMany: keys => (keys.some(official) ? 'unavailable' : vault.useMany(keys)),
    },
    providers: new Map([[PROVIDER, { items: ITEMS, official: true, keyOf }]]),
  })
  expect(port.layerOf({ provider: PROVIDER, official: true, access: own })).toEqual({
    ok: { layer: 'tenant' },
  })
})

it('serves the port as modelCredential through the real Cordis proxy and withdraws it with the fiber', async () => {
  const calls: string[] = []
  const port: CredentialPort = {
    layerOf: () => {
      calls.push('layerOf')
      return { ok: { layer: 'official' } }
    },
    resolve: () => {
      calls.push('resolve')
      return { ok: new Map([['apiKey', 'synthetic']]) }
    },
  }
  const ctx = new Context()
  const fiber = await ctx.plugin({
    name: 'test-credential',
    apply: child => void serveModelCredential(child, port),
  })
  const service = ctx.modelCredential
  expect(service).toBeInstanceOf(ModelCredentialService)
  const own = access('principal-a', identity('5'))
  expect(service?.layerOf({ provider: PROVIDER, official: true, access: own })).toEqual({
    ok: { layer: 'official' },
  })
  expect(
    service?.resolve({
      provider: PROVIDER,
      layer: { layer: 'official' },
      purpose: MODEL_SEND,
      access: own,
    }),
  ).toEqual({ ok: new Map([['apiKey', 'synthetic']]) })
  expect(calls).toEqual(['layerOf', 'resolve'])
  expect(Object.keys(service ?? {}).sort()).toEqual(['ctx', 'layerOf', 'name', 'resolve'])
  await fiber.dispose()
  expect(ctx.modelCredential).toBeUndefined()
})
