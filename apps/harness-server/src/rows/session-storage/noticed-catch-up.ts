import { noticeIsNewer, type SqlStorage, type StorageNotices } from '@omne-harness/sql-contract'
import { noticesOf } from '@omne-harness/sqlite-provider'

/** The keys of the domains whose last seq this process merged; a resubscription empties it. */
const domainMark = (
  notice: Readonly<{
    domain: { scope: { kind: string; tenant?: string }; transactionDomain: string }
  }>,
) =>
  `${notice.domain.scope.kind}:${notice.domain.scope.kind === 'tenant' ? (notice.domain.scope.tenant ?? '') : '-'}\u0000${notice.domain.transactionDomain}`

/**
 * Runs the round when a tenant-domain commit lands here, however far away it was written.
 * A notice no newer than the last one merged for its domain changes nothing; a resubscription
 * forgets every mark first, because the domains may have changed wholly.
 */
export function catchUpOnNotices(
  storage: SqlStorage,
  round: () => void,
  notices: StorageNotices | undefined = noticesOf(storage),
): Readonly<{ close(): void }> {
  if (notices === undefined) return { close: () => undefined }
  const merged = new Map<string, number>()
  const unsubscribe = notices.subscribe(notice => {
    if ('kind' in notice) {
      merged.clear()
      round()
      return
    }
    if (notice.domain.scope.kind !== 'tenant') return
    const key = domainMark(notice)
    const last = merged.get(key) ?? 0
    if (!noticeIsNewer(last, notice)) return
    merged.set(key, notice.seq)
    round()
  })
  return { close: unsubscribe }
}
