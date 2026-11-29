import type { CommitResultV2, SqlStorage } from '@omne-harness/sql-contract'

export const VIEW_KEYS = 4096

export type Told = 'applied' | 'not-applied' | 'unknown'

export type WriterView<V> = Readonly<{
  hit(key: string): V | undefined
  begin(): number
  keep(key: string, value: V, begun: number): void
  sent(): void
  told(outcome: Told): void
}>

export function createWriterView<V>(keys: number = VIEW_KEYS): WriterView<V> {
  if (!Number.isSafeInteger(keys) || keys < 1)
    throw new RangeError(`a view holds a whole number of keys above zero, got ${String(keys)}`)
  const held = new Map<string, V>()
  let onTheWay = 0
  let doubted = false
  let epoch = 0
  const current = (): boolean => onTheWay === 0 && !doubted
  return {
    hit: key => (current() ? held.get(key) : undefined),
    begin: () => epoch,
    keep(key, value, begun) {
      if (!current() || begun !== epoch) return
      held.delete(key)
      for (const oldest of held.keys()) {
        if (held.size < keys) break
        held.delete(oldest)
      }
      held.set(key, value)
    },
    sent() {
      onTheWay += 1
    },
    told(outcome) {
      onTheWay -= 1
      if (outcome === 'not-applied') return
      held.clear()
      if (outcome === 'unknown') doubted = true
      else epoch += 1
    },
  }
}

function toldOf(result: CommitResultV2): Told {
  switch (result.kind) {
    case 'committed':
      return 'applied'
    case 'rolled_back':
    case 'identity_conflict':
      return 'not-applied'
    case 'rejected_before_accept':
      return result.reason === 'writer_not_current' ? 'unknown' : 'not-applied'
    case 'unknown':
      return 'unknown'
  }
}

export function throughView(
  storage: SqlStorage,
  view: Pick<WriterView<never>, 'sent' | 'told'>,
): SqlStorage {
  return {
    database: storage.database,
    registerCombination: input => storage.registerCombination(input),
    query: identity => storage.query(identity),
    read: (request, options) => storage.read(request, options),
    async commit(request, options) {
      view.sent()
      let outcome: Told = 'unknown'
      try {
        const result = await storage.commit(request, options)
        outcome = toldOf(result)
        return result
      } finally {
        view.told(outcome)
      }
    },
  }
}

const views = new WeakMap<object, WriterView<unknown>>()

export function writerViewOf<V>(storage: SqlStorage): WriterView<V> {
  let view = views.get(storage.database)
  if (view === undefined) {
    view = createWriterView<unknown>()
    views.set(storage.database, view)
  }
  return view as WriterView<V>
}
