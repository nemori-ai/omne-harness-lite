import { createHash } from 'node:crypto'
import type { KeyBinding } from '@omne-harness/assets'
import type {
  SecretBindingKey,
  SecretCustodyManagement,
  SecretPresence,
  SettingView,
  SettingsHoldingRef,
} from '@omne-harness/settings'
import { z } from 'zod'

const targetSchema = z.tuple([z.string(), z.string(), z.string()])

/** The custody key of a secret whose category binds it: what it is bound to is a part of who it is. Undefined: something it is bound to is not there. */
export function boundKey(
  key: SecretBindingKey,
  { tag, to }: KeyBinding,
  valueOf: (item: string) => unknown,
  holdingRef: string,
): SecretBindingKey | undefined {
  const bound: string[] = []
  for (const { item, as, optional } of to) {
    const value = valueOf(item)
    if (value === undefined && optional === true) continue
    if (typeof value !== 'string') return undefined
    if (as === 'address' && !URL.canParse(value)) return undefined
    bound.push(as === 'address' ? new URL(value).href : value)
  }
  const digest = createHash('sha256').update(bound.join('\n')).digest('hex')
  const target = JSON.stringify([key.target.key, tag, holdingRef, digest])
  return { ...key, target: { ...key.target, key: target } }
}

/** What a key is bound to when its category binds it to nothing more: the holding alone. A removed asset takes its keys with it, and the name made again opens none of them. */
const HOLDING_KEYS: KeyBinding = Object.freeze({ tag: 'holding', to: Object.freeze([]) })

/** The custody key of a secret of an asset the tenant holds, of a category that binds it to nothing more. */
export function heldKey(key: SecretBindingKey, holdingRef: string): SecretBindingKey {
  const held = boundKey(key, HOLDING_KEYS, () => undefined, holdingRef)
  if (held === undefined) throw new TypeError('a key bound to its holding alone is always there')
  return held
}

type Held = Readonly<{ ref: SettingsHoldingRef; holdingRef: string }>
const sameHolding = (a: SettingsHoldingRef['holding'], provider: string, name: string): boolean =>
  a.providerId === provider && a.definitionId === name

/** Which key it is cannot be told now: a secret may well be there, so it is no `unbound`, and the others are told of as they are. */
const UNREADABLE: SecretPresence = Object.freeze({
  kind: 'bound',
  life: 'unreadable',
  configuredAt: null,
})

/** The custody as the assets of these categories use it: a key that is bound is written, told of and cleared under what it is bound to now. */
export function boundCustody(
  custody: SecretCustodyManagement,
  bindingOf: (category: string) => KeyBinding | undefined,
  items: readonly SettingView[],
  holdings: readonly Held[],
): SecretCustodyManagement {
  const isUnsettled = (category: string, name: string): boolean =>
    items.some(
      ({ owner, kind }) =>
        kind === 'unsettled' &&
        owner.kind === 'asset' &&
        owner.category === category &&
        owner.name === name,
    )
  /** What a setting of an asset is now; undefined where it is not set. */
  const valueOf = (category: string, name: string, item: string): unknown => {
    const view = items.find(
      ({ owner, item: id }) =>
        id === item && owner.kind === 'asset' && owner.category === category && owner.name === name,
    )
    return view?.kind === 'ordinary' && view.effective.value.kind === 'set'
      ? view.effective.value.value
      : undefined
  }

  const mapped = (key: SecretBindingKey): SecretBindingKey | 'unset' | 'unsettled' => {
    let value: unknown
    try {
      value = JSON.parse(key.target.key)
    } catch {
      return key
    }
    const parsed = targetSchema.safeParse(value)
    if (!parsed.success) return key
    const [provider, definition] = parsed.data
    const held = holdings.find(({ ref }) => sameHolding(ref.holding, provider, definition))
    if (held === undefined) return key
    const { category, name } = held.ref.asset
    if (category === undefined) return key
    const binding = bindingOf(category)
    if (binding === undefined) return heldKey(key, held.holdingRef)
    if (binding.to.length > 0 && isUnsettled(category, name)) return 'unsettled'
    return boundKey(key, binding, item => valueOf(category, name, item), held.holdingRef) ?? 'unset'
  }
  return {
    bind(key, secret, now) {
      const fixed = mapped(key)
      return typeof fixed === 'string' ? 'not-written' : custody.bind(fixed, secret, now)
    },
    unbind(key) {
      const fixed = mapped(key)
      return typeof fixed === 'string' ? 'not-written' : custody.unbind(fixed)
    },
    describe(key) {
      const fixed = mapped(key)
      if (fixed === 'unsettled') return UNREADABLE
      return fixed === 'unset' ? 'unavailable' : custody.describe(fixed)
    },
    describeMany(keys) {
      const pairs: { key: SecretBindingKey; fixed: SecretBindingKey }[] = []
      const states = new Map<SecretBindingKey, SecretPresence>()
      for (const key of keys) {
        const fixed = mapped(key)
        if (fixed === 'unset') return 'unavailable'
        if (fixed === 'unsettled') states.set(key, UNREADABLE)
        else pairs.push({ key, fixed })
      }
      const described = custody.describeMany(pairs.map(pair => pair.fixed))
      if (described === 'denied' || described === 'unavailable') return described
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
