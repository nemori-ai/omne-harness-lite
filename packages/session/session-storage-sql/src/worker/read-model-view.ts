import { SegmentUnreadable, viewOf } from './fork.ts'
import type { ReadPort } from '@omne-harness/sql-contract/worker'
import { big, handler, oneRow, PAGE_ROWS, scopeOf, text, type Row } from './support.ts'
import { readSharedBlobs } from './shared-blobs.ts'
import { viewMessageText } from './shared-messages.ts'

type Input = Readonly<{
  epoch: string | null
  upper: string | null
  after: string | null
  pageBytes: number
}>

function readable<T>(read: () => T): T | null {
  try {
    return read()
  } catch (error) {
    if (error instanceof SegmentUnreadable) return null
    throw error
  }
}

function cutOf(
  sizes: readonly Row[],
  pageBytes: number,
): Readonly<{ count: number; last: bigint | null }> {
  let count = 0
  let bytes = 0
  let last: bigint | null = null
  for (const row of sizes) {
    const size = Number(row['bytes'])
    if (count > 0 && bytes + size > pageBytes) break
    count += 1
    bytes += size
    last = big(row['seq'])
  }
  return { count, last }
}

function prewarmMessages(port: ReadPort, tenant: string, rows: readonly Row[]): void {
  const digests = new Set<string>()
  for (const row of rows) {
    const digest = text(row['message'])
    if (digest.startsWith('sha256:')) digests.add(digest)
  }
  if (digests.size > 0) readSharedBlobs(port, tenant, [...digests])
}

export default handler('session.model-view', (raw, port) => {
  const scope = scopeOf(raw)
  const input = raw as unknown as Input
  if (scope === null || !Number.isInteger(input.pageBytes) || input.pageBytes < 1)
    throw new Error('invalid input')
  const bind = [scope.tenant, scope.session]
  const journal = oneRow(
    port,
    'SELECT epoch FROM sl_journal WHERE tenant = ? AND session = ? LIMIT 1',
    bind,
  )
  if (journal === undefined) return { kind: 'absent' }
  const epoch = text(journal['epoch'])
  const view = viewOf(port, scope, epoch)
  const current = { epoch, upper: String(view.upper()) }
  if (input.epoch !== null && input.epoch !== epoch) return { kind: 'epoch-changed', current }
  const upper = input.upper === null ? BigInt(current.upper) : BigInt(input.upper)
  const after = input.after === null ? 0n : BigInt(input.after)
  if (after < 0n || upper > BigInt(current.upper) || after > upper)
    return { kind: 'invalid-bounds' }
  const sizes = readable(() => view.sizes(after, upper, Math.min(PAGE_ROWS, input.pageBytes)))
  if (sizes === null) return { kind: 'unreadable' }
  const cut = cutOf(sizes, input.pageBytes)
  const taken =
    cut.last === null ? [] : readable(() => view.rows(after, cut.last as bigint, cut.count))
  if (taken === null) return { kind: 'unreadable' }
  prewarmMessages(port, scope.tenant, taken)
  const lastSeq = cut.last ?? after
  return {
    kind: 'page',
    basis: { epoch, upper: String(upper) },
    rows: taken.map(row => ({
      seq: String(row['seq']),
      entry: text(row['entry']),
      bytes: Number(row['bytes']),
      prefixDigest: text(row['prefix_digest']),
      ...(row['provenance'] == null ? {} : { provenance: JSON.parse(text(row['provenance'])) }),
      message: JSON.parse(viewMessageText(port, scope.tenant, text(row['message']))),
    })),
    next: lastSeq < upper ? String(lastSeq) : null,
  }
})
