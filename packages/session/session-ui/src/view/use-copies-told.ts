import type { Reader } from '@omne-harness/shell-contract'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { CopiesTold } from '../model/copies-here.ts'

type Placed = Readonly<{
  key: string
  at: Readonly<{ workspace: string; instance: string }> | null
}>
type Told = Reader<CopiesTold>

export const NO_COPIES_TOLD: Told = { get: () => undefined, subscribe: () => () => undefined }

/** Of the places on the line, those that are copies, each with how many files are not in its source yet. */
export function useCopiesTold(
  told: Told,
  tenant: string,
  places: readonly Placed[],
): ReadonlyMap<string, number | null> {
  const teller = useSyncExternalStore(told.subscribe, told.get)
  const named = JSON.stringify([...new Set(places.flatMap(({ at }) => at?.workspace ?? []))])
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = (JSON.parse(named) as readonly string[]).map(
        workspace => teller?.subscribe(tenant, workspace, listener) ?? (() => undefined),
      )
      return () => stops.forEach(stop => stop())
    },
    [teller, tenant, named],
  )
  const now = useSyncExternalStore(subscribe, () =>
    JSON.stringify(
      places.flatMap(({ key, at }) => {
        const left = at === null ? undefined : teller?.unlanded(tenant, at)
        return left === undefined ? [] : [[key, left]]
      }),
    ),
  )
  return useMemo(() => new Map(JSON.parse(now) as readonly [string, number | null][]), [now])
}
