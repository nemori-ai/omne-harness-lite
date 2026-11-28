import type { TenantId } from '@omne-harness/legal-identity'
import type { ManagementType, ManagementTypes } from '@omne-harness/workspace-contract'

/** The types there now for the tenant who asks. The governance layer asks them; it never names one. */
export interface TypeLookup {
  named(name: string, tenant: TenantId): ManagementType | null
  /** Every type, the one that extends the most first. */
  specificFirst(tenant: TenantId): readonly ManagementType[]
}

/** The lookup over the types there for a tenant now, each name at most once. */
export function typeLookup(present: (tenant: TenantId) => readonly ManagementType[]): TypeLookup {
  return {
    named: (name, tenant) => present(tenant).find(type => type.name === name) ?? null,
    specificFirst(tenant) {
      const types = new Map(present(tenant).map(type => [type.name, type]))
      /** How many types this one extends, directly or not. A missing or cyclic parent ends the count. */
      const depth = (type: ManagementType): number => {
        const seen = new Set<string>([type.name])
        let parent = type.extends
        while (parent !== null && !seen.has(parent)) {
          seen.add(parent)
          parent = types.get(parent)?.extends ?? null
        }
        return seen.size - 1
      }
      return [...types.values()].sort((a, b) => depth(b) - depth(a) || a.name.localeCompare(b.name))
    },
  }
}

/** The types held in memory, for a use without the registry: every tenant sees them all, and a name with two types has none. */
export function createManagementTypes(): ManagementTypes & TypeLookup {
  let held: readonly Readonly<{ type: ManagementType }>[] = []
  const present = (): readonly ManagementType[] => {
    const distinct = [...new Set(held.map(each => each.type))]
    return distinct.filter(type =>
      distinct.every(other => other === type || other.name !== type.name),
    )
  }
  return {
    contribute(type) {
      const mine = { type }
      held = [...held, mine]
      return {
        release() {
          held = held.filter(each => each !== mine)
        },
      }
    },
    ...typeLookup(present),
  }
}
