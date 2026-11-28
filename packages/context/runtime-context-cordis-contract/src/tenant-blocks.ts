import {
  declarationDigest,
  type ContextBlockKey,
  type NeedBinding,
  type StaticBlock,
  type StaticContribution,
  type StaticRegistration,
} from '@omne-harness/runtime-context-contract'

/** One item of the point: a block's declaration with its supply, or a reader's binding of a need to a block. */
export type TenantBlockItem =
  | Readonly<{ kind: 'block'; block: StaticBlock }>
  | Readonly<{ kind: 'need'; binding: NeedBinding }>

/** Where an item stands on the point, and what makes two of them the same item. */
export function placeOf(
  item: TenantBlockItem,
): Readonly<{ key: ContextBlockKey; id: string; digest: string }> {
  if (item.kind === 'block') {
    const { declaration } = item.block
    return { key: declaration.key, id: '', digest: declarationDigest(declaration) }
  }
  const { need, key } = item.binding
  const digest = JSON.stringify([need.name, need.consumer, need.necessity, need.purpose])
  return { key, id: `need:${need.name}`, digest }
}

export const itemsOf = (contribution: StaticContribution): readonly TenantBlockItem[] => [
  ...(contribution.blocks ?? []).map(block => ({ kind: 'block', block }) as const),
  ...(contribution.needs ?? []).map(binding => ({ kind: 'need', binding }) as const),
]

/** The registration a tenant's items make: a block declared twice differently is left out, with the needs bound to it. */
export function registrationOf(
  items: readonly TenantBlockItem[],
  conflicting: ReadonlySet<ContextBlockKey>,
): StaticRegistration {
  const blocks = new Map<ContextBlockKey, StaticBlock>()
  for (const item of items)
    if (item.kind === 'block' && !conflicting.has(item.block.declaration.key))
      blocks.set(item.block.declaration.key, item.block)
  const needs = items.flatMap(item =>
    item.kind === 'need' && blocks.has(item.binding.key) ? [item.binding] : [],
  )
  return { blocks: [...blocks.values()], needs }
}

export interface StaticRegistry {
  /** Adds a contribution and returns what takes it back. */
  register(contribution: StaticContribution): () => void
  current(): StaticRegistration
}

/** The blocks held in memory, for a use without the registry: every tenant sees them all. */
export function createStaticRegistry(): StaticRegistry {
  let held: readonly Readonly<{ items: readonly TenantBlockItem[] }>[] = []
  return {
    register(contribution) {
      const mine = { items: itemsOf(contribution) }
      held = [...held, mine]
      return () => {
        held = held.filter(each => each !== mine)
      }
    },
    current() {
      const items = held.flatMap(each => each.items)
      const digests = new Map<ContextBlockKey, Set<string>>()
      for (const item of items) {
        if (item.kind !== 'block') continue
        const { key, digest } = placeOf(item)
        digests.set(key, new Set([...(digests.get(key) ?? []), digest]))
      }
      const conflicting = new Set([...digests].flatMap(([key, set]) => (set.size > 1 ? [key] : [])))
      return registrationOf(items, conflicting)
    },
  }
}
