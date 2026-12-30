import type { TenantId } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { SessionTitles } from '../model/session-titles.ts'

export const NO_TITLES: Reader<SessionTitles> = {
  get: () => undefined,
  subscribe: () => () => undefined,
}

/** The titles of the groups' sessions, read again whenever the set of groups changes. */
export function useSessionTitles(
  titles: Reader<SessionTitles>,
  tenant: TenantId,
  groups: readonly string[],
): ReadonlyMap<string, string | null> {
  const source = useSyncExternalStore(titles.subscribe, titles.get)
  const [known, setKnown] = useState<ReadonlyMap<string, string | null>>(new Map())
  const asked = groups.filter(group => group !== '').join('\n')
  useEffect(() => {
    if (source === undefined || asked === '') return undefined
    let gone = false
    source.read(tenant, asked.split('\n')).then(
      read => {
        if (!gone) setKnown(current => new Map([...current, ...read]))
      },
      () => undefined,
    )
    return () => {
      gone = true
    }
  }, [source, tenant, asked])
  return known
}
