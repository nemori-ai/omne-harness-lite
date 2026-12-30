import { readTenantText } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { SessionTitles } from '../model/sessions.ts'

const NONE: Reader<SessionTitles> = { get: () => undefined, subscribe: () => () => {} }

/** The titles of these sessions as the assembly lends them, asked in one read; null for an untitled one, none for one it does not know or cannot read. */
export function useSessionTitles(
  titles: Reader<SessionTitles> | undefined,
  tenant: string,
  sessions: readonly string[],
): ReadonlyMap<string, string | null> {
  const source = useSyncExternalStore((titles ?? NONE).subscribe, (titles ?? NONE).get)
  const [known, setKnown] = useState<ReadonlyMap<string, string | null>>(new Map())
  const asked = JSON.stringify([...sessions].sort())
  useEffect(() => {
    const id = readTenantText(tenant)
    const wanted = JSON.parse(asked) as string[]
    if (source === undefined || id === undefined || wanted.length === 0) return undefined
    let gone = false
    source.read(id, wanted).then(
      read => gone || setKnown(now => new Map([...now, ...read])),
      () => undefined,
    )
    return () => {
      gone = true
    }
  }, [source, tenant, asked])
  return known
}
