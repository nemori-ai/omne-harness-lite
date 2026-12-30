import { createHash } from 'node:crypto'
import { z } from 'zod'
import type {
  SecretBindingKey,
  SecretCustodyManagement,
  SecretPresence,
  SettingView,
  SettingsHoldingRef,
} from '@omne-harness/settings'
const targetSchema = z.tuple([z.string(), z.string(), z.string()])
/** Every address a secret is sent to. */
export type SecretAddresses = Readonly<{ target: string; readingTarget?: string | undefined }>
/** The addresses are part of the secret's custody identity; an old address never unlocks a new one. */
export function searchCredentialKey(
  key: SecretBindingKey,
  { target, readingTarget }: SecretAddresses,
  holdingRef: string,
): SecretBindingKey {
  const addresses = [target, ...(readingTarget === undefined ? [] : [readingTarget])]
  return {
    ...key,
    target: {
      ...key.target,
      key: JSON.stringify([
        key.target.key,
        'web-search-target',
        holdingRef,
        createHash('sha256')
          .update(addresses.map(address => new URL(address).href).join('\n'))
          .digest('hex'),
      ]),
    },
  }
}
export function targetBoundSearchCustody(
  custody: SecretCustodyManagement,
  items: readonly SettingView[],
  holdings: readonly Readonly<{ ref: SettingsHoldingRef; holdingRef: string }>[],
): SecretCustodyManagement {
  const addressed = (id: keyof SecretAddresses) =>
    new Map(
      items.flatMap(item =>
        item.owner.kind === 'asset' &&
        item.owner.category === 'web-search' &&
        item.item === id &&
        item.kind === 'ordinary' &&
        item.effective.value.kind === 'set' &&
        typeof item.effective.value.value === 'string'
          ? [[item.owner.name, item.effective.value.value] as const]
          : [],
      ),
    )
  const targets = addressed('target')
  const readingTargets = addressed('readingTarget')
  const mapped = (key: SecretBindingKey): SecretBindingKey | undefined => {
    let value: unknown
    try {
      value = JSON.parse(key.target.key)
    } catch {
      return key
    }
    const parsed = targetSchema.safeParse(value)
    if (!parsed.success) return key
    const [provider, name] = parsed.data
    const held = holdings.find(
      ref =>
        ref.ref.holding.providerId === provider &&
        ref.ref.holding.definitionId === name &&
        ref.ref.asset.category === 'web-search',
    )
    if (held === undefined) return key
    const target = targets.get(held.ref.asset.name)
    if (target === undefined) return undefined
    try {
      const readingTarget = readingTargets.get(held.ref.asset.name)
      return searchCredentialKey(key, { target, readingTarget }, held.holdingRef)
    } catch {
      return undefined
    }
  }
  return {
    bind(key, secret, at) {
      const fixed = mapped(key)
      return fixed === undefined ? 'not-written' : custody.bind(fixed, secret, at)
    },
    unbind(key) {
      const fixed = mapped(key)
      return fixed === undefined ? 'not-written' : custody.unbind(fixed)
    },
    describe(key) {
      const fixed = mapped(key)
      return fixed === undefined ? 'unavailable' : custody.describe(fixed)
    },
    describeMany(keys) {
      const pairs: { key: SecretBindingKey; fixed: SecretBindingKey }[] = []
      for (const key of keys) {
        const fixed = mapped(key)
        if (fixed === undefined) return 'unavailable'
        pairs.push({ key, fixed })
      }
      const described = custody.describeMany(pairs.map(pair => pair.fixed))
      if (described === 'denied' || described === 'unavailable') return described
      const states = new Map<SecretBindingKey, SecretPresence>()
      for (const pair of pairs) {
        const presence = described.states.get(pair.fixed)
        if (presence === undefined) return 'unavailable'
        states.set(pair.key, presence)
      }
      return { kind: 'states', states }
    },
    list: (scope, after, limit) => custody.list(scope, after, limit),
  }
}
