import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import { useEffect, useState } from 'react'
import { useReader } from './reader.ts'
import type { DrbSessionPicker } from './sessions.ts'
import { sessionById, sessionsNamed, type SessionNaming } from './words.ts'

const NO_PICKER: Reader<DrbSessionPicker> = {
  get: () => undefined,
  subscribe: () => () => undefined,
}

/** The names of the tenant's sessions as the session interface lists them now; without it, or before it answers, ids. */
export function useSessionNaming(
  sessions: Reader<DrbSessionPicker> | undefined,
  tenant: TenantId,
): SessionNaming {
  const picker = useReader(sessions ?? NO_PICKER)
  const [say, setSay] = useState<SessionNaming>(() => sessionById)
  useEffect(() => {
    if (picker === undefined) return undefined
    let live = true
    picker.list(encodeTenantText(tenant)).then(
      listing => {
        if (!live || listing.kind !== 'listed') return
        const names = new Map(listing.sessions.map(each => [each.session, each.label]))
        setSay(() => sessionsNamed(names))
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [picker, tenant])
  return say
}
