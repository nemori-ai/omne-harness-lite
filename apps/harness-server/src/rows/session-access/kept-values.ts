import type { Context } from '@deepseek-ai/cordis'
import type { KeptValues } from '@omne-harness/session-access'
import { sessionKeptValuesKey, type SessionKeptValues } from '@omne-harness/session-adapters/cordis'

/** The values a session's records refer to, as the execution record's row reads them for the tenant asking. */
export function keptValues(ctx: Context): KeptValues | undefined {
  const kept = ctx.get(sessionKeptValuesKey) as SessionKeptValues | undefined
  if (kept === undefined) return undefined
  return {
    async read(input) {
      const read = await kept.read(input)
      return 'ok' in read ? { kind: 'read', value: read.ok } : { kind: 'unavailable' }
    },
  }
}
