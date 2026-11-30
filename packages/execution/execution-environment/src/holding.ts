/** Where registrations are held. Two of one key whose digests differ are both held, and neither is in effect. */
export interface RegistrationHolding {
  hold(key: string, digest: string, item: object): () => void
  current(): readonly object[]
}

export type RegistryHolding = Readonly<{
  providers: RegistrationHolding
  facilities: RegistrationHolding
}>

/** Registrations held in memory, for a use without the registry of extension points. */
export function heldInMemory(): RegistrationHolding {
  let held: readonly Readonly<{ key: string; digest: string; item: object }>[] = []
  return {
    hold(key, digest, item) {
      const mine = { key, digest, item }
      held = [...held, mine]
      return () => {
        held = held.filter(each => each !== mine)
      }
    },
    current() {
      const digests = new Map<string, Set<string>>()
      for (const { key, digest } of held)
        digests.set(key, new Set([...(digests.get(key) ?? []), digest]))
      const taken = new Set<string>()
      return held.flatMap(({ key, item }) => {
        if ((digests.get(key)?.size ?? 0) > 1 || taken.has(key)) return []
        taken.add(key)
        return [item]
      })
    },
  }
}

/** What a registry does with its holding: hold, withdraw and read what is in effect. */
export function registrations(holding?: RegistryHolding) {
  const held = holding ?? { providers: heldInMemory(), facilities: heldInMemory() }
  const withdrawals = new Map<object, () => void>()
  let minted = 0
  const digest = (key: string) => `${key}#${(minted += 1)}`
  return {
    serving: (entry: object) => held.providers.current().includes(entry),
    facility: <D extends Readonly<{ key: string }>>(key: string) =>
      (held.facilities.current() as readonly D[]).find(each => each.key === key),
    holdProvider(key: string, entry: object) {
      withdrawals.set(entry, held.providers.hold(key, digest(key), entry))
    },
    withdrawProvider(entry: object) {
      withdrawals.get(entry)?.()
      withdrawals.delete(entry)
    },
    holdFacility: (key: string, descriptor: object) =>
      held.facilities.hold(key, digest(key), descriptor),
  }
}
