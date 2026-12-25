import type { DrbProtocol } from '@omne-harness/drb-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { useEffect, useRef } from 'react'

type Client = ClientOf<DrbProtocol>

/** Calls `changed` at each frame of `changed`, until it is stopped: the DRBs of the tenant may have changed. */
export function followChanges(client: Client, tenant: TenantId, changed: () => void): () => void {
  const observe = (client as { observe?: Partial<Client['observe']> }).observe?.changed
  if (observe === undefined) return () => undefined
  const abort = new AbortController()
  const frames = observe({ tenant }, { signal: abort.signal })
  void (async () => {
    try {
      for (;;) {
        const next = await frames.next()
        if (next.done === true || abort.signal.aborted) return
        changed()
      }
    } catch {
      return
    }
  })()
  return () => abort.abort()
}

/** What is shown is read again when the DRBs of the tenant may have changed. */
export function useDrbChanges(client: Client, tenant: TenantId, changed: () => void): void {
  const latest = useRef(changed)
  latest.current = changed
  useEffect(() => followChanges(client, tenant, () => latest.current()), [client, tenant])
}
