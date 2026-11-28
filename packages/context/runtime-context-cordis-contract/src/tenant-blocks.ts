import {
  declarationDigest,
  judgeBinding,
  judgeNeed,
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

const READERS: ReadonlySet<unknown> = new Set(['tool', 'extension', 'coordinator'])
const RECOVERIES: ReadonlySet<unknown> = new Set(['persisted', 'reread', 'recompute'])
const DISCLOSURES: ReadonlySet<unknown> = new Set(['plain', 'eligibility-checked'])
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isSchema = (value: unknown): boolean =>
  isRecord(value) &&
  isRecord(value['~standard']) &&
  value['~standard']['version'] === 1 &&
  typeof value['~standard']['validate'] === 'function'

function isBlock(key: string, block: unknown): boolean {
  if (!isRecord(block) || typeof block['supply'] !== 'function') return false
  const declared = block['declaration']
  if (!isRecord(declared)) return false
  const { consumers, parameterSchema } = declared
  return (
    declared['key'] === key &&
    declared['kind'] === 'supplied' &&
    declared['volatility'] === 'per-read' &&
    RECOVERIES.has(declared['recovery']) &&
    DISCLOSURES.has(declared['disclosure']) &&
    typeof declared['required'] === 'boolean' &&
    typeof declared['carriesPrevious'] === 'boolean' &&
    isSchema(declared['schema']) &&
    (parameterSchema === undefined || isSchema(parameterSchema)) &&
    Array.isArray(consumers) &&
    consumers.length > 0 &&
    consumers.every(each => READERS.has(each))
  )
}

function isNeed(key: string, id: string, binding: unknown): boolean {
  if (!isRecord(binding) || binding['key'] !== key) return false
  const need = judgeNeed(binding['need'])
  if ('failure' in need || id !== `need:${need.ok.name}`) return false
  const { translate, integrator } = binding
  return translate === undefined || (typeof translate === 'function' && READERS.has(integrator))
}

/** A tenant's item counts when the holder can register it: a block read at each read and never by the model, or a need whose binding holds. */
export function counts(
  entry: Readonly<{ key: string; id: string; scope: readonly string[]; item: unknown }>,
): boolean {
  if (entry.scope.length === 0) return true
  const { key, id, item } = entry
  try {
    if (!isRecord(item)) return false
    if (item['kind'] === 'block') return id === '' && isBlock(key, item['block'])
    return item['kind'] === 'need' && isNeed(key, id, item['binding'])
  } catch {
    return false
  }
}

export function withJudgedBindings(
  registration: StaticRegistration,
  entries: readonly Readonly<{ scope: readonly string[]; item: TenantBlockItem }>[],
): StaticRegistration {
  const tenants = new Set(
    entries.flatMap(({ scope, item }) =>
      scope.length > 0 && item.kind === 'need' ? [item.binding] : [],
    ),
  )
  const declared = new Map(
    registration.blocks.map(({ declaration }) => [declaration.key, declaration]),
  )
  const descriptors = { get: (key: ContextBlockKey) => declared.get(key) }
  const needs = registration.needs.filter(
    binding =>
      !tenants.has(binding) ||
      'ok' in judgeBinding(binding, { descriptors, registrationRequired: false }),
  )
  return { blocks: registration.blocks, needs }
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
