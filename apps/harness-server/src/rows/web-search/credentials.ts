import type { KeyBinding } from '@omne-harness/assets'
import type { SecretBindingKey } from '@omne-harness/settings'
import { boundKey } from '../settings/bound-keys.ts'

/** Every address a secret is sent to. */
export type SecretAddresses = Readonly<{ target: string; readingTarget?: string | undefined }>

/** The addresses are part of the custody identity of the key; an old address never unlocks a new one. */
export const SEARCH_KEYS: KeyBinding = Object.freeze({
  tag: 'web-search-target',
  to: Object.freeze([
    { item: 'target', as: 'address' },
    { item: 'readingTarget', as: 'address', optional: true },
  ] as const),
})
export function searchCredentialKey(
  key: SecretBindingKey,
  addresses: SecretAddresses,
  holdingRef: string,
): SecretBindingKey {
  const values: Readonly<Record<string, unknown>> = addresses
  const bound = boundKey(key, SEARCH_KEYS, item => values[item], holdingRef)
  if (bound === undefined) throw new TypeError('a search address is not an address')
  return bound
}
