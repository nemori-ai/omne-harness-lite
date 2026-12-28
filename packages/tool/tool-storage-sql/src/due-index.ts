import type {
  DueEntry,
  LedgerCommitInput,
  LedgerDomain,
  LedgerDueRead,
  ToolLedgerStore,
} from '@omne-harness/tool'
import { DUE_READ_ENTRIES } from './worker/schema.ts'

type Instant = Parameters<ToolLedgerStore['due']>[1]

export const LAST_INSTANT = '9999-12-31T23:59:59.999Z' as Instant

export const DUE_KEPT = DUE_READ_ENTRIES

export const nameOf = (domain: LedgerDomain): string =>
  domain.kind === 'call' ? domain.call : domain.key

const idOf = (domain: LedgerDomain, key: string): string =>
  JSON.stringify([domain.kind, nameOf(domain), key])

const domainIdOf = (domain: LedgerDomain): string => JSON.stringify([domain.kind, nameOf(domain)])

const domainOf = (domain: LedgerDomain): LedgerDomain =>
  domain.kind === 'call'
    ? { kind: 'call', tenant: domain.tenant, call: domain.call }
    : { kind: domain.kind, tenant: domain.tenant, key: domain.key }

/** SQLite's BINARY collation: the bytes of the UTF-8 text. */
const byBytes = (left: string, right: string): number =>
  Buffer.compare(Buffer.from(left), Buffer.from(right))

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

/** Every due entry of one tenant, kept as commits change it. Asked before the earliest is due, it answers without
 *  looking at the rest: most of what a tenant holds is due long after, and there is more of it with every call. */
export class DueIndex {
  readonly #entries = new Map<string, DueEntry>()
  readonly #idsOf = new Map<string, Set<string>>()
  /** The earliest instant, as text; null: to be found again. An instant is ASCII, so its text sorts as its bytes do. */
  #earliest: string | null = LAST_INSTANT

  /** The index from a read of every entry, or null when the read may have been cut. */
  static of(read: Extract<LedgerDueRead, { kind: 'complete' }>): DueIndex | null {
    if (read.entries.length >= DUE_KEPT) return null
    const index = new DueIndex()
    for (const entry of read.entries) index.#put(entry)
    return index
  }

  answer(now: Instant, limit: number): LedgerDueRead {
    if (this.#entries.size === 0 || this.#first() > now) return { kind: 'complete', entries: [] }
    const entries = [...this.#entries.values()]
      .filter(entry => entry.dueAt <= now)
      .sort(inReadOrder)
      .slice(0, Math.min(limit, DUE_READ_ENTRIES))
    return { kind: 'complete', entries }
  }

  /** Follows a commit that answered committed. False: it holds too many to be read whole again, and is to be let go. */
  follows(input: LedgerCommitInput): boolean {
    const domain = domainOf(input.domain)
    for (const write of input.writes)
      if (write.kind === 'drop') this.#drop(domainIdOf(domain))
      else if (write.kind === 'schedule')
        this.#put({ domain, key: write.key, dueAt: write.dueAt })
      else if (write.kind === 'unschedule') this.#remove(domainIdOf(domain), idOf(domain, write.key))
    return this.#entries.size < DUE_KEPT
  }

  #first(): string {
    if (this.#earliest !== null) return this.#earliest
    let first: string = LAST_INSTANT
    for (const { dueAt } of this.#entries.values()) if (dueAt < first) first = dueAt
    this.#earliest = first
    return first
  }

  #put(entry: DueEntry): void {
    const id = idOf(entry.domain, entry.key)
    const of = domainIdOf(entry.domain)
    this.#remove(of, id)
    this.#entries.set(id, entry)
    const ids = this.#idsOf.get(of)
    if (ids === undefined) this.#idsOf.set(of, new Set([id]))
    else ids.add(id)
    if (this.#earliest !== null && entry.dueAt < this.#earliest) this.#earliest = entry.dueAt
  }

  #remove(of: string, id: string): void {
    const gone = this.#entries.get(id)
    if (gone === undefined) return
    this.#entries.delete(id)
    const ids = this.#idsOf.get(of)
    ids?.delete(id)
    if (ids?.size === 0) this.#idsOf.delete(of)
    if (gone.dueAt === this.#earliest) this.#earliest = null
  }

  #drop(of: string): void {
    for (const id of [...(this.#idsOf.get(of) ?? [])]) this.#remove(of, id)
  }
}
