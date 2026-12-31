import type { Context } from '@deepseek-ai/cordis'
import { localityKey, type Heeded, type Locality } from '../../locality/index.ts'

/** Each tenant another process committed in, for a change feed of this process that heeds these commits; nothing without
 *  locality. With a system domain, every tenant at each commit another process made there. */
export function elsewhereOf(
  ctx: Context,
  heeds: Heeded,
): (told: (tenant: string) => void) => () => void {
  const locality = ctx.get(localityKey, false) as Locality | undefined
  return told => {
    if (locality === undefined) return () => undefined
    const signal = locality.signal('access.elsewhere', heeds)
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
