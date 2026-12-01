import type {
  DueEntry,
  LedgerCommitInput,
  LedgerDomain,
  LedgerDueRead,
  ToolLedgerStore,
} from '@omne-harness/tool'
import { DUE_READ_ENTRIES } from './worker/schema.ts'

type Instant = Parameters<ToolLedgerStore['due']>[1]

/** Every due entry of one tenant, by domain kind, domain name and key. */
export type DueIndex = ReadonlyMap<string, DueEntry>

export const LAST_INSTANT = '9999-12-31T23:59:59.999Z' as Instant

export const DUE_KEPT = DUE_READ_ENTRIES

export const nameOf = (domain: LedgerDomain): string =>
  domain.kind === 'call' ? domain.call : domain.key

const idOf = (domain: LedgerDomain, key: string): string =>
  JSON.stringify([domain.kind, nameOf(domain), key])

const domainOf = (domain: LedgerDomain): LedgerDomain =>
  domain.kind === 'call'
    ? { kind: 'call', tenant: domain.tenant, call: domain.call }
    : { kind: domain.kind, tenant: domain.tenant, key: domain.key }

/** SQLite's BINARY collation: the bytes of the UTF-8 text. */
const byBytes = (left: string, right: string): number =>
  Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'))

/** The order of the due read: `ORDER BY due_at, key, kind, name`. */
function inReadOrder(left: DueEntry, right: DueEntry): number {
  return (
    byBytes(left.dueAt, right.dueAt) ||
    byBytes(left.key, right.key) ||
    byBytes(left.domain.kind, right.domain.kind) ||
    byBytes(nameOf(left.domain), nameOf(right.domain))
  )
}

export const touchesDue = (input: LedgerCommitInput): boolean =>
  input.writes.some(
    write => write.kind === 'drop' || write.kind === 'schedule' || write.kind === 'unschedule',
  )

/** The whole index from a read of every entry, or null when the read may have been cut. */
export function dueIndexOf(read: Extract<LedgerDueRead, { kind: 'complete' }>): DueIndex | null {
  if (read.entries.length >= DUE_KEPT) return null
  return new Map(read.entries.map(entry => [idOf(entry.domain, entry.key), entry]))
}

export function dueAnswer(index: DueIndex, now: Instant, limit: number): LedgerDueRead {
  const entries = [...index.values()]
    .filter(entry => byBytes(entry.dueAt, now) <= 0)
    .sort(inReadOrder)
    .slice(0, Math.min(limit, DUE_READ_ENTRIES))
  return { kind: 'complete', entries }
}

/** The index after a commit that answered committed. */
export function dueAfter(index: DueIndex, input: LedgerCommitInput): DueIndex | null {
  const next = new Map(index)
  const domain = domainOf(input.domain)
  for (const write of input.writes)
    if (write.kind === 'drop') {
      for (const [id, entry] of next)
        if (entry.domain.kind === domain.kind && nameOf(entry.domain) === nameOf(domain))
          next.delete(id)
    } else if (write.kind === 'schedule')
      next.set(idOf(domain, write.key), { domain, key: write.key, dueAt: write.dueAt })
    else if (write.kind === 'unschedule') next.delete(idOf(domain, write.key))
  return next.size >= DUE_KEPT ? null : next
}
