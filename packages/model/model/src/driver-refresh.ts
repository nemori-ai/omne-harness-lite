import type { ModelDriveInput } from '@omne-harness/model-contract/provider'
import { tenantCodec } from '@omne-harness/legal-identity'

const keyOf = <P>(input: Pick<ModelDriveInput<P>, 'tenant' | 'call'>): string | undefined => {
  const text = tenantCodec.encode(input.tenant)
  return text.ok ? JSON.stringify([text.value, input.call]) : undefined
}

export type Refreshes = Map<string, { requested: boolean; completion: Promise<void> }>
type Target<P> = Pick<ModelDriveInput<P>, 'tenant' | 'call'>

/** One refresh of a call runs at a time for each source; a call that comes while one runs makes it run again. */
export function refreshing<P>(refreshes: Refreshes, refresh: (input: Target<P>) => Promise<void>) {
  return (input: Target<P>, source: 'control' | 'receive' = 'control'): void => {
    const callKey = keyOf(input)
    if (!callKey) return
    const key = JSON.stringify([callKey, source])
    const pending = refreshes.get(key)
    if (pending) {
      pending.requested = true
      return
    }
    const work = { requested: true, completion: Promise.resolve() }
    refreshes.set(key, work)
    work.completion = (async () => {
      try {
        while (work.requested) {
          work.requested = false
          try {
            await refresh(input)
          } catch {}
        }
      } finally {
        refreshes.delete(key)
      }
    })()
  }
}
