import type { DrbProtocol } from '@omne-harness/drb-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { useEffect, useRef } from 'react'

type Client = ClientOf<DrbProtocol>

const BACKOFF = [1000, 2000, 5000, 10_000, 30_000]

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const end = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
      resolve()
    }
    const timer = setTimeout(end, ms)
    signal.addEventListener('abort', end, { once: true })
  })
}

/** Calls `changed` at each frame of `changed`, until it is stopped: the DRBs of the tenant may have changed. One that ends is opened again after a pause. */
export function followChanges(client: Client, tenant: TenantId, changed: () => void): () => void {
  const observe = (client as { observe?: Partial<Client['observe']> }).observe?.changed
  if (observe === undefined) return () => undefined
  const abort = new AbortController()
  const { signal } = abort
  void (async () => {
    for (let failed = 0; !signal.aborted; failed += 1) {
      try {
        const frames = observe({ tenant }, { signal })
        for (let next = await frames.next(); next.done !== true; next = await frames.next()) {
          failed = 0
          if (!signal.aborted) changed()
        }
      } catch {
        // An observation that throws is one that ended: it is opened again below.
      }
      if (!signal.aborted) await delay(BACKOFF[Math.min(failed, BACKOFF.length - 1)] ?? 0, signal)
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
