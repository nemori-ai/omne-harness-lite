import type { TenantId } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { SessionTitles } from '../model/session-titles.ts'

const SHOWN_SESSION = 12
const UNTITLED_SHOWN = 8
export const NO_TITLES: Reader<SessionTitles> = {
  get: () => undefined,
  subscribe: () => () => undefined,
}

/** A group is named by its session's title; untitled, the way the session list names it; unknown, by its reference. */
export function groupTitle(group: string, titles: ReadonlyMap<string, string | null>): string {
  if (group === '') return '不属于会话的问题'
  const title = titles.get(group)
  if (title === null) return `未命名的会话 ${group.slice(0, UNTITLED_SHOWN)}`
  if (title !== undefined) return title
  return `会话 ${group.length > SHOWN_SESSION ? `${group.slice(0, SHOWN_SESSION)}…` : group}`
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
