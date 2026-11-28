import type { CommitResultV2, SqlStorage } from '@omne-harness/sql-contract'

export const CALL_VIEW_CALLS = 1024
export const CALL_VIEW_BYTES = 16 * 1024 * 1024
export const CALL_VIEW_CALL_BYTES = 256 * 1024

export type CallViewBounds = Readonly<{ calls?: number; bytes?: number; callBytes?: number }>

export type CallTold = 'applied' | 'not-applied' | 'unknown'

/** What the only writer of the call records holds of them: the text of a call as the store last answered it. */
export type CallView = Readonly<{
  hit(key: string): string | undefined
  begin(): number
  keep(key: string, text: string, begun: number): void
  sent(key: string): void
  told(key: string, outcome: CallTold): void
  readonly size: number
  readonly bytes: number
}>

function bound(value: number | undefined, fallback: number, name: string): number {
  const given = value ?? fallback
  if (!Number.isSafeInteger(given) || given < 0)
    throw new RangeError(`callView.${name} must be a whole number >= 0, got ${String(given)}`)
  return given
}

export function createCallView(bounds: CallViewBounds = {}): CallView {
  const calls = bound(bounds.calls, CALL_VIEW_CALLS, 'calls')
  const budget = bound(bounds.bytes, CALL_VIEW_BYTES, 'bytes')
  const largest = bound(bounds.callBytes, CALL_VIEW_CALL_BYTES, 'callBytes')
  const held = new Map<string, string>()
  const onTheWay = new Map<string, number>()
  const doubted = new Set<string>()
  let used = 0
  let epoch = 0
  const drop = (key: string): void => {
    const text = held.get(key)
    if (text === undefined) return
    held.delete(key)
    used -= text.length
  }
  const current = (key: string): boolean => !onTheWay.has(key) && !doubted.has(key)
  return {
    hit(key) {
      const text = current(key) ? held.get(key) : undefined
      if (text === undefined) return undefined
      held.delete(key)
      held.set(key, text)
      return text
    },
    begin: () => epoch,
    keep(key, text, begun) {
      if (!current(key) || begun !== epoch) return
      drop(key)
      if (text.length > largest) return
      held.set(key, text)
      used += text.length
      for (const oldest of held.keys()) {
        if (held.size <= calls && used <= budget) break
        drop(oldest)
      }
    },
    sent(key) {
      onTheWay.set(key, (onTheWay.get(key) ?? 0) + 1)
    },
    told(key, outcome) {
      const left = (onTheWay.get(key) ?? 1) - 1
      if (left === 0) onTheWay.delete(key)
      else onTheWay.set(key, left)
      if (outcome === 'not-applied') return
      drop(key)
      if (outcome === 'unknown') doubted.add(key)
      else epoch += 1
    },
    get size() {
      return held.size
    },
    get bytes() {
      return used
    },
  }
}

export function toldOf(result: CommitResultV2): CallTold {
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

const views = new WeakMap<object, CallView>()

export function callViewOf(storage: SqlStorage, bounds?: CallViewBounds): CallView {
  let view = views.get(storage.database)
  if (view === undefined) {
    view = createCallView(bounds)
    views.set(storage.database, view)
  }
  return view
}

export const callKey = (domain: string, tenant: string, call: string): string =>
  JSON.stringify([domain, tenant, call])
