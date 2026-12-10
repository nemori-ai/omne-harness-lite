import { tenantCodec } from '@omne-harness/legal-identity'
import type { Media } from '@omne-harness/media-contract'
import {
  rested,
  type Next,
  type Rested,
  type RestedOptions,
  type TimeSource,
} from '@omne-harness/time-source'

export type MediaSweepPorts = Readonly<{
  /** The custody now; undefined while media is not loaded. */
  custody(): Pick<Media['custody'], 'sweep'> | undefined
  limit: number
  /** How long till a tenant that still has something to delete is swept again. */
  againMs: number
}>

/** The one text a tenant is keyed by; null for a text that is no tenant. */
export function tenantKey(text: string): string | null {
  const parsed = tenantCodec.parse(text)
  if (!parsed.ok) return null
  const encoded = tenantCodec.encode(parsed.value)
  return encoded.ok ? encoded.value : null
}

/** One round for one tenant: it comes again while something to delete is left, comes at the first expiry otherwise, and rests when nothing can expire. A sweep that did not answer throws: the round stays owed. */
export async function sweepTenant(ports: MediaSweepPorts, tenant: string): Promise<Next> {
  const custody = ports.custody()
  if (custody === undefined) throw new Error('media is not there now')
  const parsed = tenantCodec.parse(tenant)
  if (!parsed.ok) return 'rest'
  const swept = await custody.sweep({ tenant: parsed.value, limit: ports.limit })
  if (!('ok' in swept)) throw new Error(`the media sweep answered ${swept.failure.kind}`)
  if (swept.ok.more) return { after: ports.againMs }
  return swept.ok.next === null ? 'rest' : { at: Date.parse(swept.ok.next) }
}

/** The rounds of the tenants this process holds. A round of a tenant it does not hold, woken or come due after the hold ended, sweeps nothing and rests. */
export function heldSweeps(
  time: TimeSource,
  ports: MediaSweepPorts,
  held: () => readonly string[],
  options: RestedOptions & Readonly<{ warn(error: unknown): void }>,
): Rested<string> {
  const { warn, ...waits } = options
  return rested<string>(
    time,
    async tenant => {
      if (!held().includes(tenant)) return 'rest'
      return sweepTenant(ports, tenant).catch((error: unknown) => {
        warn(error)
        throw error
      })
    },
    waits,
  )
}
