import type { ProviderName } from '@omne-harness/model-contract'
import {
  MODEL_SEND,
  readCredentialLayer,
  selectCredentialLayer,
  type CredentialFailure,
  type CredentialItemState,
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

export function createSecretCredentialPort<P = unknown>(
  options: SecretCredentialPortOptions,
): CredentialPort<P> {
  const { custody, providers } = options

  const keyedItems = (source: CredentialProviderSource, scope: SecretScope) =>
    source.items.map(item => ({ item, key: source.keyOf(scope, item) }))

  function reading(
    source: CredentialProviderSource,
    scope: SecretScope,
  ): Outcome<CredentialLayerReading, CredentialFailure> {
    const keyed = keyedItems(source, scope)
    const described = custody.describeMany(keyed.map(entry => entry.key))
    if (described === 'denied' || described === 'unavailable') return fail({ kind: described })
    const states = new Map<string, CredentialItemState>()
    for (const entry of keyed) {
      const presence = described.states.get(entry.key)
      if (presence === undefined) return fail({ kind: 'unavailable' })
      states.set(entry.item, presence.kind === 'unbound' ? 'unbound' : presence.life)
    }
    return succeed(states)
  }

  return {
    layerOf({ provider, official, access }) {
      const source = providers.get(provider)
      if (source === undefined) return fail({ kind: 'denied' })
      const tenant = reading(source, { layer: 'tenant', tenant: access.tenant })
      if ('failure' in tenant) return tenant
      const holdsTenantItem = [...tenant.ok.values()].some(state => state !== 'unbound')
      let deployment: CredentialLayerReading | null = null
      if (official && source.official && !holdsTenantItem) {
        const read = reading(source, { layer: 'official' })
        if ('failure' in read) return read
        deployment = read.ok
      }
      return selectCredentialLayer({
        items: source.items,
        tenant: tenant.ok,
        official: deployment,
        profileOfficial: official,
      })
    },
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
