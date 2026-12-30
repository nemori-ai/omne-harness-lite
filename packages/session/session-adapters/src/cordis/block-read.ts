import type { ExecutionView } from '../journal/index.ts'
import { namesOfLoop, openRefs } from './content-refs.ts'
import type { HeldBlocks } from './held-blocks.ts'
import { blobRowDigest } from './journal-batch.ts'
import { readBlob, type Reader } from './journal-read.ts'

// Reads content blocks by row digest into a cache; answers the first one the store does not hold.

export type BlockScope = Readonly<{ tenant: string; execution: string }>

export async function fetchBlobClosure(
  read: Reader,
  scope: BlockScope,
  digests: Iterable<string>,
  into: Map<string, string>,
): Promise<string | null> {
  for (const digest of digests) {
    if (into.has(digest)) continue
    const payload = await readBlob(read, scope.tenant, scope.execution, digest)
    if (typeof payload !== 'string') return digest
    into.set(digest, payload)
  }
  return null
}

/** Reads the blocks the view of an execution names. */
export async function fetchNamed(
  read: Reader,
  tenant: string,
  execution: ExecutionView,
  into: HeldBlocks,
): Promise<string | null> {
  const scope = { tenant, execution: execution.execution }
  const { named, order } = namesOfLoop(execution.loop)
  const through = order.length
  const came = order.slice(into.fetchedOf(named)).map(blobRowDigest)
  const missing = await fetchBlobClosure(read, scope, came, into)
  if (missing !== null) return missing
  into.fetched(named, through)
  return fetchBlobClosure(read, scope, [...openRefs(execution)].map(blobRowDigest), into)
}
