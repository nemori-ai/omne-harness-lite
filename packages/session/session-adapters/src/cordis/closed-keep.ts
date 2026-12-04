import type { AgentExecutionId } from '@omne-harness/agent-contract'
import type { ExecutionItem } from '@omne-harness/session-storage-sql/participants'
import { refsIn } from './content-refs.ts'
import { blobRowDigest } from './journal-batch.ts'
import { itemText, underText, type ItemRef } from '../testing/closed-items.ts'

export const KEPT_CLOSED_BYTES = 4 * 1024 * 1024
const KEPT_UNDER = 1024

const underOf = (item: string): string | null => {
  const at = item.lastIndexOf('","')
  return at < 0 ? null : `${item.slice(0, at + 1)},`
}

// What a read under a prefix found, with the items published under it since: keys and bodies.
type Under = {
  readonly execution: string
  readonly family: string
  readonly prefix: string
  readonly bodies: Map<string, unknown>
}

type Kept = Readonly<{
  execution: string
  body: unknown
  blocks: readonly (readonly [string, string])[]
  bytes: number
}>

function frozen<T>(value: T): T {
  if (Object.isFrozen(value)) return value
  for (const member of Object.values(value as object)) frozen(member)
  return Object.freeze(value)
}

export class ClosedKeep {
  readonly #items = new Map<string, Kept>()
  readonly #under = new Map<string, Under>()
  readonly #bound: number
  #bytes = 0

  constructor(bound = KEPT_CLOSED_BYTES) {
    this.#bound = bound
  }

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
      if (this.#bytes <= this.#bound) break
      this.#remove(oldest)
    }
  }

  keepUnder(ref: ItemRef, bodies: ReadonlyMap<string, unknown>): void {
    this.#putUnder(ref, bodies)
  }

  published(execution: string, family: string, item: string, body: unknown): void {
    const prefix = family === 'result' ? underOf(item) : null
    if (prefix === null) return
    const ref = {
      execution: execution as AgentExecutionId,
      family,
      item: prefix,
      under: true as const,
    }
    let under = this.#under.get(underText(ref))
    if (under === undefined) {
      this.#putUnder(ref, new Map())
      under = this.#under.get(underText(ref))!
    }
    under.bodies.set(item, body)
  }

  settled(execution: string): void {
    for (const [text, kept] of this.#items) if (kept.execution === execution) this.#remove(text)
    for (const [text, under] of this.#under)
      if (under.execution === execution) this.#under.delete(text)
  }

  clear(): void {
    this.#items.clear()
    this.#under.clear()
    this.#bytes = 0
  }

  peek(text: string): Readonly<{ body: unknown; blocks: ReadonlyMap<string, string> }> | undefined {
    const kept = this.#items.get(text)
    return kept === undefined ? undefined : { body: kept.body, blocks: new Map(kept.blocks) }
  }

  lendUnder(
    ref: ItemRef,
    into: Readonly<{ fetched: Map<string, unknown>; lentBlocks: Map<string, string> }>,
  ): boolean {
    const under = this.#under.get(underText(ref))
    if (under === undefined) return false
    const items = [...under.bodies.keys()]
    for (const item of items) {
      const text = itemText({ ...ref, item })
      if (!this.lend(text, into)) into.fetched.set(text, under.bodies.get(item))
    }
    into.fetched.set(underText(ref), items)
    return true
  }

  #putUnder(ref: ItemRef, bodies: ReadonlyMap<string, unknown>): void {
    this.#under.delete(underText(ref))
    this.#under.set(underText(ref), {
      execution: ref.execution,
      family: ref.family,
      prefix: ref.item,
      bodies: new Map(bodies),
    })
    for (const oldest of this.#under.keys()) {
      if (this.#under.size <= KEPT_UNDER) break
      this.#under.delete(oldest)
    }
  }

  lend(
    text: string,
    into: Readonly<{ fetched: Map<string, unknown>; lentBlocks: Map<string, string> }>,
  ): boolean {
    const kept = this.#items.get(text)
    if (kept === undefined) return false
    into.fetched.set(text, kept.body)
    for (const [row, payload] of kept.blocks) into.lentBlocks.set(row, payload)
    return true
  }

  #remove(text: string): void {
    const kept = this.#items.get(text)
    if (kept === undefined) return
    this.#items.delete(text)
    this.#bytes -= kept.bytes
  }
}
