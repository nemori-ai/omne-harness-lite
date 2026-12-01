import type { DrbProtocol } from '@omne-harness/drb-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { useEffect, useRef } from 'react'

type Client = ClientOf<DrbProtocol>

/** Calls `changed` at each frame of `changed`: the DRBs of the tenant may have changed, so what is shown is read again. */
export function useDrbChanges(client: Client, tenant: TenantId, changed: () => void): void {
  const latest = useRef(changed)
  latest.current = changed
  useEffect(() => {
    const observe = (client as { observe?: Partial<Client['observe']> }).observe?.changed
    if (observe === undefined) return
    const abort = new AbortController()
    const frames = observe({ tenant }, { signal: abort.signal })
    void (async () => {
      try {
        for (;;) {
          const next = await frames.next()
          if (next.done === true || abort.signal.aborted) return
          latest.current()
        }
      } catch {
        return
      }
    })()
    return () => abort.abort()
  }, [client, tenant])
}
