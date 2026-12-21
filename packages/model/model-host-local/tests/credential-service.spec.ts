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
    layersOf: inputs => {
      calls.push('layersOf')
      return inputs.map(() => ({ ok: { layer: 'official' } as const }))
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
  expect(service?.layersOf?.([{ provider: PROVIDER, official: true, access: own }])).toEqual([
    { ok: { layer: 'official' } },
  ])
  expect(
    service?.resolve({
      provider: PROVIDER,
      layer: { layer: 'official' },
      purpose: MODEL_SEND,
      access: own,
    }),
  ).toEqual({ ok: new Map([['apiKey', 'synthetic']]) })
  expect(calls).toEqual(['layerOf', 'layersOf', 'resolve'])
  expect(Object.keys(service ?? {}).sort()).toEqual(['ctx', 'layerOf', 'name', 'resolve'])
  await fiber.dispose()
  expect(ctx.modelCredential).toBeUndefined()
})

it('falls back to layerOf per query when the served port has no layersOf', async () => {
  const calls: string[] = []
  const port: CredentialPort = {
    layerOf: query => {
      calls.push(query.provider)
      return { ok: { layer: 'tenant' } }
    },
    resolve: () => ({ ok: new Map() }),
  }
  const ctx = new Context()
  const fiber = await ctx.plugin({
    name: 'test-credential-fallback',
    apply: child => void serveModelCredential(child, port),
  })
  const own = access('principal-a', identity('5'))
  const queries = [PROVIDER, BARE].map(provider => ({ provider, official: true, access: own }))
  expect(ctx.modelCredential?.layersOf?.(queries)).toEqual([
    { ok: { layer: 'tenant' } },
    { ok: { layer: 'tenant' } },
  ])
  expect(calls).toEqual([PROVIDER, BARE])
  expect(Object.keys(ctx.modelCredential ?? {}).sort()).toEqual([
    'ctx',
    'layerOf',
    'name',
    'resolve',
  ])
  await fiber.dispose()
})

it('batches tenant and official secret lookups across providers in at most two custody calls', () => {
  const vault = vaultAt('batch')
  const own = access('principal-a', identity('5'))
  const tenantScope: SecretScope = { layer: 'tenant', tenant: own.tenant }
  const names = ['p1', 'p2', 'p3', 'p4', 'p5'] as const
  const providers = new Map(
    names.map(name => [
      providerName(name),
      { items: ITEMS, official: true, keyOf: testKeyOf(name) },
    ]),
  )
  for (const name of ['p1', 'p2', 'p3'] as const)
    for (const item of ITEMS)
      vault.bind(testKeyOf(name)(tenantScope, item), secretText(`synthetic-${name}-${item}`), null)
  for (const item of ITEMS)
    vault.bind(
      testKeyOf('p4')({ layer: 'official' }, item),
      secretText(`synthetic-official-${item}`),
      null,
    )
  let describes = 0
  const port = createSecretCredentialPort<string>({
    custody: {
      describeMany: keys => {
        describes += 1
        return vault.describeMany(keys)
      },
      useMany: keys => vault.useMany(keys),
    },
    providers,
  })
  const queries = [
    ...names.map(name => ({ provider: providerName(name), official: true, access: own })),
    { provider: providerName('p4'), official: false, access: own },
    { provider: providerName('unknown'), official: true, access: own },
  ]
  expect(typeof port.layersOf).toBe('function')
  const results = port.layersOf?.(queries)
  expect(results).toEqual([
    { ok: { layer: 'tenant' } },
    { ok: { layer: 'tenant' } },
    { ok: { layer: 'tenant' } },
    { ok: { layer: 'official' } },
    { failure: { kind: 'missing' } },
    { failure: { kind: 'missing' } },
    { failure: { kind: 'denied' } },
  ])
  expect(describes).toBeLessThanOrEqual(2)
})

it('uses one custody call and never reads the official layer when every provider is tenant-bound', () => {
  const vault = vaultAt('all-tenant')
  const own = access('principal-a', identity('5'))
  const tenantScope: SecretScope = { layer: 'tenant', tenant: own.tenant }
  const names = ['t1', 't2', 't3', 't4', 't5', 't6'] as const
  const providers = new Map(
    names.map(name => [
      providerName(name),
      { items: ITEMS, official: true, keyOf: testKeyOf(name) },
    ]),
  )
  for (const name of names)
    for (const item of ITEMS)
      vault.bind(testKeyOf(name)(tenantScope, item), secretText(`synthetic-${name}-${item}`), null)
  let describes = 0
  let officialTouches = 0
  const port = createSecretCredentialPort<string>({
    custody: {
      describeMany: keys => {
        describes += 1
        if (keys.some(key => key.scope.layer === 'official')) officialTouches += 1
        return vault.describeMany(keys)
      },
      useMany: keys => vault.useMany(keys),
    },
    providers,
  })
  const queries = names.map(name => ({
    provider: providerName(name),
    official: true,
    access: own,
  }))
  expect(port.layersOf?.(queries)).toEqual(names.map(() => ({ ok: { layer: 'tenant' } })))
  expect(describes).toBe(1)
  expect(officialTouches).toBe(0)
})

it('keeps a tenant-bound provider working when the official layer is unreadable', () => {
  const vault = vaultAt('official-down')
  const own = access('principal-a', identity('5'))
  const tenantScope: SecretScope = { layer: 'tenant', tenant: own.tenant }
  const tenantKeyOf = testKeyOf('bound')
  const officialKeyOf = testKeyOf('official-only')
  for (const item of ITEMS)
    vault.bind(tenantKeyOf(tenantScope, item), secretText(`synthetic-${item}`), null)
  for (const item of ITEMS)
    vault.bind(officialKeyOf({ layer: 'official' }, item), secretText(`official-${item}`), null)
  const official = (key: Parameters<typeof vault.describe>[0]) => key.scope.layer === 'official'
  const port = createSecretCredentialPort<string>({
    custody: {
      describeMany: keys => (keys.some(official) ? 'unavailable' : vault.describeMany(keys)),
      useMany: keys => (keys.some(official) ? 'unavailable' : vault.useMany(keys)),
    },
    providers: new Map([
      [providerName('bound'), { items: ITEMS, official: true, keyOf: tenantKeyOf }],
      [providerName('official-only'), { items: ITEMS, official: true, keyOf: officialKeyOf }],
    ]),
  })
  const queries = [
    { provider: providerName('bound'), official: true, access: own },
    { provider: providerName('official-only'), official: true, access: own },
  ]
  expect(port.layersOf?.(queries)).toEqual([
    { ok: { layer: 'tenant' } },
    { failure: { kind: 'unavailable' } },
  ])
})

it('isolates tenants, partial tenant layers and official-disabled queries inside one batch', () => {
  const vault = vaultAt('batch-isolation')
  const own = access('principal-a', identity('5'))
  const other = access('principal-b', identity('6'))
  const provider = providerName('partial')
  const keyOf = testKeyOf('partial')
  for (const item of ITEMS)
    vault.bind(keyOf({ layer: 'official' }, item), secretText(`official-${item}`), null)
  vault.bind(
    keyOf({ layer: 'tenant', tenant: own.tenant }, ITEMS[0]),
    secretText('tenant-first'),
    null,
  )
  let describes = 0
  const port = createSecretCredentialPort<string>({
    custody: {
      describeMany: keys => {
        describes += 1
        return vault.describeMany(keys)
      },
      useMany: keys => vault.useMany(keys),
    },
    providers: new Map([[provider, { items: ITEMS, official: true, keyOf }]]),
  })
  const queries = [
    { provider, official: true, access: own },
    { provider, official: true, access: other },
    { provider, official: false, access: other },
  ]
  expect(port.layersOf?.(queries)).toEqual([
    { failure: { kind: 'incomplete', missing: [ITEMS[1]] } },
    { ok: { layer: 'official' } },
    { failure: { kind: 'missing' } },
  ])
  expect(describes).toBe(2)
  const officialDisabled = createSecretCredentialPort<string>({
    custody: {
      describeMany: keys => {
        describes += 1
        return vault.describeMany(keys)
      },
      useMany: keys => vault.useMany(keys),
    },
    providers: new Map([[provider, { items: ITEMS, official: true, keyOf }]]),
  })
  const before = describes
  expect(officialDisabled.layersOf?.([{ provider, official: false, access: own }])).toEqual([
    { failure: { kind: 'incomplete', missing: [ITEMS[1]] } },
  ])
  expect(describes - before).toBe(1)
  expect(port.layersOf?.([])).toEqual([])
})
