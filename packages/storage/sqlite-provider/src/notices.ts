import {
  isOwnerDomain,
  type CommitNotice,
  type CommitPosition,
  type DomainRef,
  type SqlStorage,
  type StorageNotices,
  type StorageScope,
} from '@omne-harness/sql-contract'
import { scopeKey } from './fields.ts'

type SharedCommits = Readonly<{ seq: number; lastBy: string | undefined; lastByAnother: number }>

const NONE: SharedCommits = { seq: 0, lastBy: undefined, lastByAnother: 0 }

const domainKey = (domain: DomainRef): string =>
  `${domain.scope.kind}:${domain.scope.kind === 'tenant' ? domain.scope.tenant : '-'}:${domain.transactionDomain}`

export type OriginNotice = CommitNotice & Readonly<{ origin?: string }>

const STARTED =
  /* wall-clock: internal-name -- A generation is named from when its process started, so that a restarted service repeats none. */ Date.now() *
  1000
let generations = 0

export function storageGeneration(): number {
  generations += 1
  return STARTED + generations
}

/** The notices of one storage: what committed, numbered per domain on one generation. */
export class Notices implements StorageNotices {
  private readonly subscribers = new Set<(notice: CommitNotice) => void>()
  private readonly seqs = new Map<string, number>()
  private readonly scopes = new Map<string, SharedCommits>()
  private readonly generation: number

  constructor(generation: number) {
    this.generation = generation
  }

  subscribe(onNotice: (notice: CommitNotice) => void): () => void {
    this.subscribers.add(onNotice)
    return () => {
      this.subscribers.delete(onNotice)
    }
  }

  publish(domain: DomainRef, origin?: string, writers?: readonly string[]): void {
    const key = domainKey(domain)
    const seq = (this.seqs.get(key) ?? 0) + 1
    this.seqs.set(key, seq)
    const scopeSeq = this.tallied(domain, origin)
    const notice: OriginNotice = {
      domain,
      generation: this.generation,
      seq,
      ...(scopeSeq === undefined ? {} : { scopeSeq }),
      ...(writers === undefined ? {} : { writers }),
      ...(origin === undefined ? {} : { origin }),
    }
    this.emit(notice)
  }

  private tallied(domain: DomainRef, origin: string | undefined): number | undefined {
    if (isOwnerDomain(domain.transactionDomain)) return undefined
    const key = scopeKey(domain.scope)
    const { seq, lastBy, lastByAnother } = this.scopes.get(key) ?? NONE
    const next = {
      seq: seq + 1,
      lastBy: origin,
      lastByAnother: lastBy === origin ? lastByAnother : seq,
    }
    this.scopes.set(key, next)
    return next.seq
  }

  positionOf(scope: StorageScope): CommitPosition {
    return { generation: this.generation, seq: (this.scopes.get(scopeKey(scope)) ?? NONE).seq }
  }

  lastByOthers(scope: StorageScope, origin: string | undefined): number {
    const { seq, lastBy, lastByAnother } = this.scopes.get(scopeKey(scope)) ?? NONE
    return lastBy === origin ? lastByAnother : seq
  }

  /** Says this subscriber's kept state may be wholly stale, without naming a seq to merge with. */
  resubscribed(): void {
    this.emit({ kind: 'resubscribed' })
  }

  /** Hands a notice this side did not number itself (one that came over a transport) to subscribers. */
  deliver(notice: CommitNotice): void {
    this.emit(notice)
  }

  private emit(notice: CommitNotice): void {
    for (const subscriber of this.subscribers) {
      try {
        subscriber(notice)
      } catch {
        // A subscriber that throws loses its own notice; the others still hear it.
      }
    }
  }
}

const attached = new WeakMap<SqlStorage, StorageNotices>()

export function attachNotices(storage: SqlStorage, notices: StorageNotices): void {
  attached.set(storage, notices)
}

export const CARRIED_NOTICES = Symbol.for('omne-harness.sqlite-provider.notices')

export type ScopePositions = Pick<Notices, 'positionOf' | 'lastByOthers'>

/** The notices that belong to this storage, whichever transport it is: in-process or service client. */
export function noticesOf(storage: SqlStorage): StorageNotices | undefined {
  const carried = (storage as { [CARRIED_NOTICES]?: StorageNotices })[CARRIED_NOTICES]
  return attached.get(storage) ?? carried
}

export function positionsOf(storage: SqlStorage): ScopePositions | undefined {
  const notices = noticesOf(storage)
  return notices instanceof Notices ? notices : undefined
}
