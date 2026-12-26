import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'

type Client = Readonly<{
  observe: Pick<ClientOf<SessionProtocol>['observe'], 'observe-sessions'>
}>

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

/** Follows the changes of a tenant's list until it is let go; an observation that ends is opened again after a pause. */
export function followList(client: Client, tenant: TenantId, changed: () => void): () => void {
  const controller = new AbortController()
  const { signal } = controller
  void (async () => {
    for (let failed = 0; !signal.aborted; failed += 1) {
      try {
        const frames = client.observe['observe-sessions']({ tenant }, { signal })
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
  return () => controller.abort()
}
