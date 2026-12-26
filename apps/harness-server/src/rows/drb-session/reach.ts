import type { Context } from '@deepseek-ai/cordis'
import { drbKey, type DrbService } from '@omne-harness/drb-cordis-contract/cordis'
import { selectedDrb, type DrbId, type TenantId as DrbTenantId } from '@omne-harness/drb-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type {} from '@omne-harness/session-cordis-contract/cordis'
import type { ConsumerReads } from './consumers.ts'
import type { SessionStands } from './session-side.ts'

/** The entry a Run starts with: the session is busy from here. */
const RUN_STARTED = 'run.started'
const KINDS = [
  'session.created',
  'session.workspace-changed',
  'session.archived',
  'session.unarchived',
]

/** What a session reaches now, read from its state when a batch that may change it is committed; undefined when the batch cannot. */
const mayChange = (kinds: readonly string[]) => kinds.some(kind => KINDS.includes(kind))

export function reachOf(kinds: readonly string[], stands: SessionStands): DrbId | null | undefined {
  if (!mayChange(kinds)) return undefined
  return stands.kind === 'there' && !stands.archived ? selectedDrb(stands.selected) : null
}

/** After the session writer commits, tells DRB what each session reaches now, one session at a time. */
export function followReach(
  ctx: Context,
  reads: Pick<ConsumerReads, 'session' | 'system'>,
  by: Readonly<{ kind: 'system'; component: string }>,
): void {
  const chains = new Map<string, Promise<void>>()
  const tell = async (tenant: TenantId, session: SessionId, kinds: readonly string[]) => {
    const stood = await reads.session.stands(tenant, session)
    const text = tenantCodec.encode(tenant)
    if (stood.kind !== 'read' || !text.ok) return
    const to = reachOf(kinds, stood.value)
    const use = (ctx.get(drbKey, false) as DrbService | undefined)?.use
    if (to === undefined || use === undefined) return
    const asker = { tenant: text.value as DrbTenantId, principal: reads.system }
    await use.moved(asker, by, session, to)
    void ctx
      .parallel('drb-cordis-contract/users-changed', asker.tenant, 'moved')
      .catch(() => undefined)
  }
  ctx.on('session-cordis-contract/committed', (tenant, session, _revision, _source, kinds) => {
    if (kinds.includes(RUN_STARTED)) {
      const text = tenantCodec.encode(tenant)
      if (text.ok)
        void ctx
          .parallel('drb-cordis-contract/users-changed', text.value as DrbTenantId, 'busy')
          .catch(() => undefined)
    }
    if (!mayChange(kinds)) return
    const key = `${String(tenant)}/${session}`
    const next = (chains.get(key) ?? Promise.resolve())
      .then(() => tell(tenant, session, kinds))
      .catch(() => undefined)
      .finally(() => chains.get(key) === next && chains.delete(key))
    chains.set(key, next)
  })
}
