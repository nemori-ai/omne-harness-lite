import type { Context } from '@deepseek-ai/cordis'
import type { DomainRef } from '@omne-harness/sql-contract'
import { localityKey, type Locality } from '../../locality/index.ts'

/** Each tenant another process committed in, for a change feed of this process; nothing without locality. With a
 *  system domain as the source, every tenant at each commit another process made there. */
export function elsewhereOf(
  ctx: Context,
  source?: DomainRef,
): (told: (tenant: string) => void) => () => void {
  const locality = ctx.get(localityKey, false) as Locality | undefined
  return told => {
    if (locality === undefined) return () => undefined
    const signal = locality.signal('access.elsewhere', source)
    const unsub = signal.subscribe(told)
    return () => {
      unsub()
      signal.withdraw()
    }
  }
}

/** Two subscriptions ended as one. */
export const bothEnded =
  (first: () => void, second: () => void): (() => void) =>
  () => {
    first()
    second()
  }
