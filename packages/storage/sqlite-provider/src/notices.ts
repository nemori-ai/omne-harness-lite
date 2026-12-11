import type {
  CommitNotice,
  DomainRef,
  SqlStorage,
  StorageNotices,
} from '@omne-harness/sql-contract'

const domainKey = (domain: DomainRef): string =>
  `${domain.scope.kind}:${domain.scope.kind === 'tenant' ? domain.scope.tenant : '-'}:${domain.transactionDomain}`

export type OriginNotice = CommitNotice & Readonly<{ origin?: string }>

let generations = 0

/** One generation per storage created in this process; a restarted service gets a larger one. */
export function storageGeneration(): number {
  generations += 1
  return generations
}

/** The notices of one storage: what committed, numbered per domain on one generation. */
export class Notices implements StorageNotices {
  private readonly subscribers = new Set<(notice: CommitNotice) => void>()
  private readonly seqs = new Map<string, number>()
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

  publish(domain: DomainRef, origin?: string): void {
    const key = domainKey(domain)
    const seq = (this.seqs.get(key) ?? 0) + 1
    this.seqs.set(key, seq)
    const notice: OriginNotice = {
      domain,
      generation: this.generation,
      seq,
      ...(origin === undefined ? {} : { origin }),
    }
    this.emit(notice)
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

/** The notices that belong to this storage, whichever transport it is: in-process or service client. */
export function noticesOf(storage: SqlStorage): StorageNotices | undefined {
  const carried = (storage as { [CARRIED_NOTICES]?: StorageNotices })[CARRIED_NOTICES]
  return attached.get(storage) ?? carried
}
