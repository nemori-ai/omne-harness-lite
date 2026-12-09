import {
  isOwnerDomain,
  noticeIsNewer,
  type SqlStorage,
  type StorageNotices,
} from '@omne-harness/sql-contract'
import { noticesOf } from '@omne-harness/sqlite-provider'

/** The keys of the domains whose last seq this process merged; a resubscription empties it. */
const domainMark = (
  notice: Readonly<{
    domain: { scope: { kind: string; tenant?: string }; transactionDomain: string }
  }>,
) =>
  `${notice.domain.scope.kind}:${notice.domain.scope.kind === 'tenant' ? (notice.domain.scope.tenant ?? '') : '-'}\u0000${notice.domain.transactionDomain}`

/** Runs the round when a commit of a domain the tenant shares lands here, however far away it was written: not one of a session's or a slot's own domain, which only its holder writes. A resubscription forgets every mark. */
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
    if (isOwnerDomain(notice.domain.transactionDomain)) return
    const key = domainMark(notice)
    const last = merged.get(key) ?? 0
    if (!noticeIsNewer(last, notice)) return
    merged.set(key, notice.seq)
    round()
  })
  return { close: unsubscribe }
}

/** One round at a time, at each beat and at each notice; what is asked during a round gets one more after it. */
export function keepCaughtUp(
  storage: SqlStorage,
  round: () => Promise<unknown>,
  everyMs: number,
  notices: StorageNotices | undefined = noticesOf(storage),
): Readonly<{ close(): void }> {
  let running = false
  let asked = false
  const catchUp = (): void => {
    asked = true
    if (running) return
    running = true
    asked = false
    void round().finally(() => {
      running = false
      if (asked) catchUp()
    })
  }
  const timer = setInterval(catchUp, everyMs)
  timer.unref?.()
  const noticed = catchUpOnNotices(storage, catchUp, notices)
  return {
    close: () => {
      clearInterval(timer)
      noticed.close()
    },
  }
}
