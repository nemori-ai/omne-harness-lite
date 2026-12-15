import {
  isOwnerDomain,
  type CommitNotice,
  type CommitPosition,
  type StorageNotices,
} from '@omne-harness/sql-contract'
import { markOf } from './held-tenants.ts'

/** How long after a commit of the tenant a process looks: a burst of commits is one look. */
export const NOTICED_AFTER_MS = 200

export type NoticedPorts = Readonly<{
  notices: StorageNotices | undefined
  after(ms: number, run: () => void): () => void
}>

type Committed = Exclude<CommitNotice, Readonly<{ kind: 'resubscribed' }>>

const committedElsewhere = (notice: Committed): string | undefined => {
  if (notice.own === true || notice.domain.scope.kind !== 'tenant') return undefined
  if (isOwnerDomain(notice.domain.transactionDomain)) return undefined
  return markOf(notice.domain.scope.tenant)
}

/** Tells of each tenant a domain it shares committed in, in another process, once for a burst: not the own domain of a
 *  session or a slot, which holds nothing a tenant hands on. `lost` when notices were missed for a while. */
export function noticedTenants(
  ports: NoticedPorts,
  run: (tenant: string, at?: CommitPosition) => void,
  lost: () => void,
): () => void {
  const waiting = new Map<string, () => void>()
  const heard = new Map<string, CommitPosition>()
  const unsubscribe = ports.notices?.subscribe(notice => {
    if ('kind' in notice) return lost()
    const tenant = committedElsewhere(notice)
    if (tenant === undefined) return
    const { generation, scopeSeq } = notice
    if (scopeSeq !== undefined) heard.set(tenant, { generation, seq: scopeSeq })
    if (waiting.has(tenant)) return
    const fire = (): void => {
      waiting.delete(tenant)
      const at = heard.get(tenant)
      heard.delete(tenant)
      run(tenant, at)
    }
    waiting.set(tenant, ports.after(NOTICED_AFTER_MS, fire))
  })
  return () => {
    unsubscribe?.()
    for (const cancel of waiting.values()) cancel()
  }
}
