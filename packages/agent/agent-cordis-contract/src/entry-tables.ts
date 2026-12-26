type Kept = {
  readonly id: string
  readonly instanceKey: string
  readonly operationKey: string
}

/** How many withdrawn registrations still answer a late repeat of their registration or withdrawal. */
const KEPT_WITHDRAWN = 1024

export const nothing = (): undefined => undefined

export function entryTables<E extends Kept>() {
  const records = new Map<string, E>()
  const live = new Map<string, E>()
  const operations = new Map<string, E>()
  const generations = new Map<string, number>()
  const withdrawn = new Set<E>()
  return {
    records,
    live,
    operations,
    generations,
    keepWithdrawn(entry: E): void {
      withdrawn.add(entry)
      for (const oldest of withdrawn) {
        if (withdrawn.size <= KEPT_WITHDRAWN) return
        withdrawn.delete(oldest)
        records.delete(oldest.id)
        operations.delete(oldest.operationKey)
        if (!live.has(oldest.instanceKey)) generations.delete(oldest.instanceKey)
      }
    },
  }
}
