import type { Media } from '@omne-harness/media-contract'
import type { TenantId } from '@omne-harness/legal-identity'

export type MediaSweepPorts = Readonly<{
  /** The custody now; undefined while media is not loaded. */
  custody(): Pick<Media['custody'], 'sweep'> | undefined
  limit: number
}>

/** One run for one tenant: its custody is swept once, up to the limit. */
export async function sweepTenant(ports: MediaSweepPorts, tenant: TenantId): Promise<void> {
  const custody = ports.custody()
  if (custody === undefined) return
  await custody.sweep({ tenant, limit: ports.limit })
}
