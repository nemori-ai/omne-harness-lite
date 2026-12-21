import type { CredentialLayer, ProviderName } from '@omne-harness/model-contract'
import {
  MODEL_SEND,
  readCredentialLayer,
  selectCredentialLayer,
  type CredentialFailure,
  type CredentialItemState,
  type CredentialLayerQuery,
  type CredentialLayerReading,
  type CredentialPort,
} from '@omne-harness/model-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  SecretBindingKey,
  SecretCustodyManagement,
  SecretCustodyUse,
  SecretScope,
} from '@omne-harness/settings'

export type CredentialProviderSource = Readonly<{
  items: readonly string[]
  official: boolean
  keyOf(scope: SecretScope, item: string): SecretBindingKey
}>

export type SecretCredentialPortOptions = Readonly<{
  custody: Pick<SecretCustodyManagement, 'describeMany'> & Pick<SecretCustodyUse, 'useMany'>
  providers: ReadonlyMap<ProviderName, CredentialProviderSource>
}>

type KeyedItem = Readonly<{ item: string; key: SecretBindingKey; id: string }>

type DescribeManyResult = ReturnType<SecretCustodyManagement['describeMany']>

function keyId(key: SecretBindingKey): string {
  const scope = key.scope
  return JSON.stringify([
    scope.layer,
    scope.layer === 'tenant' ? scope.tenant : '',
    key.target.owner,
    key.target.key,
    key.purpose,
  ])
}

function keyedItems(source: CredentialProviderSource, scope: SecretScope): readonly KeyedItem[] {
  return source.items.map(item => {
    const key = source.keyOf(scope, item)
    return { item, key, id: keyId(key) }
  })
}

function uniqueKeysOf(lists: readonly (readonly KeyedItem[])[]): Readonly<{
  keys: SecretBindingKey[]
  canonical: Map<string, SecretBindingKey>
}> {
  const canonical = new Map<string, SecretBindingKey>()
  for (const list of lists)
    for (const entry of list) if (!canonical.has(entry.id)) canonical.set(entry.id, entry.key)
  return { keys: [...canonical.values()], canonical }
}

function readingOf(
  described: DescribeManyResult,
  keyed: readonly KeyedItem[],
  canonical: ReadonlyMap<string, SecretBindingKey>,
): Outcome<CredentialLayerReading, CredentialFailure> {
  if (described === 'denied' || described === 'unavailable') return fail({ kind: described })
  const states = new Map<string, CredentialItemState>()
  for (const entry of keyed) {
    const key = canonical.get(entry.id)
    const presence = key === undefined ? undefined : described.states.get(key)
    if (presence === undefined) return fail({ kind: 'unavailable' })
    states.set(entry.item, presence.kind === 'unbound' ? 'unbound' : presence.life)
  }
  return succeed(states)
}

type PreparedQuery<P> = Readonly<{
  input: CredentialLayerQuery<P>
  source: CredentialProviderSource | undefined
  tenantKeyed: readonly KeyedItem[]
}>

type OfficialBatch = Readonly<{
  described: DescribeManyResult
  canonical: ReadonlyMap<string, SecretBindingKey>
}>

function prepareQueries<P>(
  inputs: readonly CredentialLayerQuery<P>[],
  providers: ReadonlyMap<ProviderName, CredentialProviderSource>,
): readonly PreparedQuery<P>[] {
  return inputs.map(input => {
    const source = providers.get(input.provider)
    return {
      input,
      source,
      tenantKeyed:
        source === undefined
          ? []
          : keyedItems(source, { layer: 'tenant', tenant: input.access.tenant }),
    }
  })
}

function tenantReadingsOf<P>(
  prepared: readonly PreparedQuery<P>[],
  tenantDescribed: DescribeManyResult,
  canonical: ReadonlyMap<string, SecretBindingKey>,
): Readonly<{
  readings: (Outcome<CredentialLayerReading, CredentialFailure> | undefined)[]
  officialNeeds: (readonly KeyedItem[] | undefined)[]
}> {
  const readings: (Outcome<CredentialLayerReading, CredentialFailure> | undefined)[] = []
  const officialNeeds: (readonly KeyedItem[] | undefined)[] = []
  for (const [index, item] of prepared.entries()) {
    if (item.source === undefined) continue
    const tenant = readingOf(tenantDescribed, item.tenantKeyed, canonical)
    readings[index] = tenant
    if ('failure' in tenant) continue
    const holdsTenantItem = [...tenant.ok.values()].some(state => state !== 'unbound')
    if (item.input.official && item.source.official && !holdsTenantItem)
      officialNeeds[index] = keyedItems(item.source, { layer: 'official' })
  }
  return { readings, officialNeeds }
}

function describeOfficial(
  officialNeeds: readonly (readonly KeyedItem[] | undefined)[],
  custody: Pick<SecretCustodyManagement, 'describeMany'>,
): OfficialBatch | undefined {
  const lists = officialNeeds.filter((list): list is readonly KeyedItem[] => list !== undefined)
  if (lists.length === 0) return undefined
  const unique = uniqueKeysOf(lists)
  return { described: custody.describeMany(unique.keys), canonical: unique.canonical }
}

function settleQuery<P>(
  item: PreparedQuery<P>,
  tenant: Outcome<CredentialLayerReading, CredentialFailure> | undefined,
  officialKeyed: readonly KeyedItem[] | undefined,
  official: OfficialBatch | undefined,
): Outcome<CredentialLayer, CredentialFailure> {
  if (item.source === undefined) return fail({ kind: 'denied' })
  if (tenant === undefined) return fail({ kind: 'unavailable' })
  if ('failure' in tenant) return tenant
  let deployment: CredentialLayerReading | null = null
  if (officialKeyed !== undefined && official !== undefined) {
    const read = readingOf(official.described, officialKeyed, official.canonical)
    if ('failure' in read) return read
    deployment = read.ok
  }
  return selectCredentialLayer({
    items: item.source.items,
    tenant: tenant.ok,
    official: deployment,
    profileOfficial: item.input.official,
  })
}

export function createSecretCredentialPort<P = unknown>(
  options: SecretCredentialPortOptions,
): CredentialPort<P> {
  const { custody, providers } = options

  function layersOf(
    inputs: readonly CredentialLayerQuery<P>[],
  ): readonly Outcome<CredentialLayer, CredentialFailure>[] {
    if (inputs.length === 0) return []
    const prepared = prepareQueries(inputs, providers)
    const registered = prepared.filter(item => item.source !== undefined)
    if (registered.length === 0) return prepared.map(() => fail({ kind: 'denied' }))
    const tenantKeys = uniqueKeysOf(registered.map(item => item.tenantKeyed))
    const tenantDescribed = custody.describeMany(tenantKeys.keys)
    const { readings, officialNeeds } = tenantReadingsOf(
      prepared,
      tenantDescribed,
      tenantKeys.canonical,
    )
    const official = describeOfficial(officialNeeds, custody)
    return prepared.map((item, index) =>
      settleQuery(item, readings[index], officialNeeds[index], official),
    )
  }

  return {
    layerOf(input) {
      return layersOf([input])[0] ?? fail({ kind: 'unavailable' })
    },
    layersOf,
    resolve({ provider, layer, purpose, access }) {
      const source = providers.get(provider)
      if (source === undefined || purpose !== MODEL_SEND) return fail({ kind: 'denied' })
      if (layer.layer === 'none')
        return source.items.length === 0 ? succeed(new Map()) : fail({ kind: 'denied' })
      if (layer.layer === 'official' && !source.official) return fail({ kind: 'denied' })
      const scope: SecretScope =
        layer.layer === 'official'
          ? { layer: 'official' }
          : { layer: 'tenant', tenant: access.tenant }
      const keyed = keyedItems(source, scope)
      const used = custody.useMany(keyed.map(entry => entry.key))
      if (used === 'denied' || used === 'unavailable') return fail({ kind: used })
      const states = new Map<string, CredentialItemState>()
      const secrets = new Map<string, string>()
      for (const entry of keyed) {
        const outcome = used.items.get(entry.key)
        if (outcome === undefined) return fail({ kind: 'unavailable' })
        if (outcome === 'missing') {
          states.set(entry.item, 'unbound')
        } else if (outcome === 'denied') {
          states.set(entry.item, 'revoked')
        } else if (outcome === 'unavailable') {
          states.set(entry.item, 'unreadable')
        } else {
          states.set(entry.item, 'active')
          secrets.set(entry.item, outcome.value)
        }
      }
      const usable = readCredentialLayer(source.items, states)
      return 'failure' in usable ? usable : succeed(secrets)
    },
  }
}
