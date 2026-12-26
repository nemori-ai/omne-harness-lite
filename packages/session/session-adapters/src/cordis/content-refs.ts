import { isLasting, overGrowing } from '@omne-harness/canonical-json/record'
import { isTable } from '../journal/shared-map.ts'
import {
  LOOP_FAMILY,
  releasedMaterials,
  viewItems,
  type ExecutionView,
  type ItemChange,
  type SessionJournalView,
} from '../journal/index.ts'
import { blobRef, blobRowDigest, factDigestOf, type CoreBlob } from './journal-batch.ts'
import type { Prepared } from './journal-publication.ts'

const HEX_DIGEST = /^[0-9a-f]{64}$/

// The blocks a value that can never change names: a record is read whole at every rebuild, what it held names the same.
const named = new WeakMap<object, readonly string[]>()

function refsOnce(value: object): readonly string[] {
  const known = named.get(value)
  if (known !== undefined) return known
  const refs = [...refsAnew(value, new Set())]
  named.set(value, refs)
  return refs
}

export function refsIn(value: unknown, into = new Set<string>()): Set<string> {
  if (value === null || typeof value !== 'object') return into
  if (!isLasting(value)) return refsAnew(value, into)
  for (const digest of refsOnce(value)) into.add(digest)
  return into
}

function refsAnew(value: object, into: Set<string>): Set<string> {
  const members = isTable(value) ? value.values() : Array.isArray(value) ? value : null
  if (members !== null) {
    for (const member of members) refsIn(member, into)
    return into
  }
  const record = value as Record<string, unknown>
  if (
    typeof record['digest'] === 'string' &&
    HEX_DIGEST.test(record['digest']) &&
    typeof record['size'] === 'number'
  )
    into.add(record['digest'])
  for (const member of Object.values(record)) refsIn(member, into)
  return into
}

type Counts = Map<string, number>

const count = (counts: Counts, refs: Iterable<string>): void => {
  for (const digest of refs) counts.set(digest, (counts.get(digest) ?? 0) + 1)
}

// The blocks the entries of a loop record name: its items stay open as long as the execution, and only new ones come.
const namedByLoop = overGrowing<ExecutionView['loop'][number], Counts>(
  () => new Map(),
  (so, item) => count(so, refsIn(item)),
)

export function recordRefs(view: ExecutionView, into = new Set<string>()): Set<string> {
  for (const digest of namedByLoop(view.loop).keys()) into.add(digest)
  const released = releasedMaterials(view)
  const kept = [...view.materials].filter(([key]) => !released.has(key)).map(([, item]) => item)
  return refsIn({ ...view, loop: [], materials: kept }, into)
}

// How many open items name each content block: a block no open item names leaves the caches.
export class ContentRefs {
  readonly #count: Counts = new Map()
  #byLoops: readonly ReadonlyMap<string, number>[] = []
  readonly #owned = new Set<string>()
  readonly #stored = new Map<string, Set<string>>()

  has(digest: string): boolean {
    return this.#count.has(digest) || this.#byLoops.some(named => named.has(digest))
  }

  held(caches: BlockCaches, row: string, execution: string): 'shared' | 'owned' | null {
    if (this.#stored.get(execution)?.has(row) === true) return 'shared'
    return caches.blobs.has(row) && this.#owned.has(row) ? 'owned' : null
  }

  keep(
    caches: BlockCaches,
    blobs: readonly CoreBlob[],
    contents: Iterable<string>,
    execution: string | null = null,
  ): void {
    const stored = execution === null ? null : this.#storedOf(execution)
    for (const blob of blobs) {
      caches.blobs.set(blob.digest, blob.payload)
      this.#owned.delete(blob.digest)
      stored?.add(blob.digest)
    }
    for (const payload of contents) {
      const row = blobRef(payload).digest
      if (caches.blobs.has(row)) continue
      caches.blobs.set(row, payload)
      this.#owned.add(row)
    }
  }

  forget(caches: BlockCaches, row: string): void {
    caches.blobs.delete(row)
    this.#owned.delete(row)
  }

  settled(execution: string): void {
    this.#stored.delete(execution)
  }

  #storedOf(execution: string): Set<string> {
    let stored = this.#stored.get(execution)
    if (stored === undefined) {
      stored = new Set()
      this.#stored.set(execution, stored)
    }
    return stored
  }

  reset(view: SessionJournalView): void {
    this.#count.clear()
    const executions = [...view.executions.values()]
    this.#byLoops = executions.map(({ loop }) => namedByLoop(loop))
    for (const execution of executions) {
      const released = releasedMaterials(execution)
      for (const item of viewItems(execution, LOOP_FAMILY))
        if (item.open && !(item.family === 'material' && released.has(item.item)))
          count(this.#count, refsIn(item.body))
    }
  }

  // Applies one publication; answers the blocks no open item names anymore.
  apply(changes: readonly ItemChange[]): string[] {
    const released: string[] = []
    for (const change of changes) {
      if (change.open) count(this.#count, refsIn(change.body))
      if (change.before === undefined) continue
      for (const digest of refsIn(change.before)) {
        const left = (this.#count.get(digest) ?? 0) - 1
        if (left > 0) this.#count.set(digest, left)
        else {
          this.#count.delete(digest)
          released.push(digest)
        }
      }
    }
    return released.filter(digest => !this.has(digest))
  }
}

export type BlockCaches = Readonly<{ blobs: Map<string, string>; parsed: Map<string, unknown> }>

// After a publication: caches its blocks and drops from the caches the blocks no open item names.
export function settleBlocks(
  refs: ContentRefs,
  prepared: Pick<Prepared, 'blobs' | 'changes' | 'itemRows'>,
  caches: BlockCaches,
  execution: string,
): string[] {
  refs.keep(
    caches,
    prepared.blobs,
    prepared.itemRows.contents.map(item => item.payload),
    execution,
  )
  const released = refs.apply(prepared.changes)
  for (const digest of released) {
    refs.forget(caches, blobRowDigest(digest))
    caches.parsed.delete(digest)
  }
  return released
}

// Before a rebuild: counts the view and keeps in the caches only the blocks its open items name.
export function keepNamed(refs: ContentRefs, view: SessionJournalView, caches: BlockCaches): void {
  refs.reset(view)
  for (const row of caches.blobs.keys()) if (!refs.has(factDigestOf(row))) refs.forget(caches, row)
  for (const digest of caches.parsed.keys()) if (!refs.has(digest)) caches.parsed.delete(digest)
}
