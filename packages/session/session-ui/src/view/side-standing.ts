import type { AttachedEntry, Reader } from '@omne-harness/shell-contract'
import { useCallback, useSyncExternalStore } from 'react'

/** Which tabs beside a session have nothing to show for it, told by whoever draws them. */
export type SideStanding = Readonly<{
  subscribe: (tenant: string, session: string, listener: () => void) => () => void
  isHidden: (tenant: string, session: string, tab: string) => boolean
}>

export function useShownTabs<E extends AttachedEntry>(
  standing: Reader<SideStanding> | undefined,
  tenant: string,
  session: string,
  entries: readonly E[],
): readonly E[] {
  const source = useSyncExternalStore(
    useCallback(
      (listener: () => void) => standing?.subscribe(listener) ?? (() => undefined),
      [standing],
    ),
    () => standing?.get(),
  )
  const subscribe = useCallback(
    (listener: () => void) => source?.subscribe(tenant, session, listener) ?? (() => undefined),
    [source, tenant, session],
  )
  const ids = entries.map(({ id }) => id)
  const hidden = useSyncExternalStore(subscribe, () =>
    ids.filter(id => source?.isHidden(tenant, session, id) === true).join('\n'),
  )
  const gone = new Set(hidden.split('\n'))
  return hidden === '' ? entries : entries.filter(({ id }) => !gone.has(id))
}
