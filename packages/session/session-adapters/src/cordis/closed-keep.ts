import type { AgentExecutionId } from '@omne-harness/agent-contract'
import type { ExecutionItem } from '@omne-harness/session-storage-sql/participants'
import { refsIn } from './content-refs.ts'
import { blobRowDigest } from './journal-batch.ts'
import { itemText } from '../testing/closed-items.ts'

export const KEPT_CLOSED_BYTES = 4 * 1024 * 1024

type Kept = Readonly<{
  execution: string
  body: unknown
  blocks: readonly (readonly [string, string])[]
  bytes: number
}>

function frozen<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const member of Object.values(value)) frozen(member)
  return Object.freeze(value)
}

/**
 * Closed items a provider read, kept across calls with the blocks their bodies name. The store
 * never changes a closed body; it drops content (never kept here) or reclaims the execution.
 */
export class ClosedKeep {
  readonly #items = new Map<string, Kept>()
  #bytes = 0

  keep(
    execution: AgentExecutionId,
    item: ExecutionItem,
    blocks: ReadonlyMap<string, string>,
  ): void {
    if (item.open || item.content !== undefined || item.family === 'material') return
    const named: (readonly [string, string])[] = []
    for (const row of [...refsIn(item.body)].map(blobRowDigest)) {
      const payload = blocks.get(row)
      if (payload === undefined) return
      named.push([row, payload])
    }
    const text = itemText({ execution, family: item.family, item: item.item })
    const bytes = named.reduce(
      (sum, [row, payload]) => sum + row.length + payload.length,
      JSON.stringify(item.body).length,
    )
    this.#remove(text)
    this.#items.set(text, { execution, body: frozen(item.body), blocks: named, bytes })
    this.#bytes += bytes
    for (const oldest of this.#items.keys()) {
      if (this.#bytes <= KEPT_CLOSED_BYTES) break
      this.#remove(oldest)
    }
  }

  settled(execution: string): void {
    for (const [text, kept] of this.#items) if (kept.execution === execution) this.#remove(text)
  }

  clear(): void {
    this.#items.clear()
    this.#bytes = 0
  }

  lend(into: Readonly<{ fetched: Map<string, unknown>; lentBlocks: Map<string, string> }>): void {
    for (const [text, kept] of this.#items) {
      into.fetched.set(text, kept.body)
      for (const [row, payload] of kept.blocks) into.lentBlocks.set(row, payload)
    }
  }

  #remove(text: string): void {
    const kept = this.#items.get(text)
    if (kept === undefined) return
    this.#items.delete(text)
    this.#bytes -= kept.bytes
  }
}
