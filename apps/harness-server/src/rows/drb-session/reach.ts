import type { Context } from '@deepseek-ai/cordis'
import { drbKey, type DrbService } from '@omne-harness/drb-cordis-contract/cordis'
import { type DrbId, type TenantId as DrbTenantId } from '@omne-harness/drb-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type {} from '@omne-harness/session-cordis-contract/cordis'
import type { ConsumerReads, WorkFacts } from './consumers.ts'

type Move = Readonly<{ from: DrbId | null; to: DrbId | null }>
const drbOf = (selected: WorkFacts['selection']): DrbId | null =>
  selected?.kind === 'drb' ? (selected.drb as DrbId) : null

/** What a committed batch changed in what the session reaches; null when it changed nothing of it. */
export function moveOf(kinds: readonly string[], work: WorkFacts): Move | null {
  const now = drbOf(work.selection)
  if (kinds.includes('session.archived')) return { from: now, to: null }
  if (kinds.includes('session.unarchived') || kinds.includes('session.created'))
    return { from: null, to: now }
  if (kinds.includes('session.workspace-changed')) return { from: drbOf(work.previous), to: now }
  return null
}

/** After the session writer commits, tells DRB what each session reaches now, one session at a time. */
export function followReach(
  ctx: Context,
  reads: Pick<ConsumerReads, 'readWork' | 'system'>,
  by: Readonly<{ kind: 'system'; component: string }>,
): void {
  const chains = new Map<string, Promise<void>>()
  const tell = async (tenant: TenantId, session: SessionId, kinds: readonly string[]) => {
    const work = await reads.readWork(tenant, session)
    const text = tenantCodec.encode(tenant)
    if (work === undefined || 'failure' in work || !text.ok) return
    const move = moveOf(kinds, work.ok)
    const use = (ctx.get(drbKey, false) as DrbService | undefined)?.use
    if (move === null || use === undefined) return
    const asker = { tenant: text.value as DrbTenantId, principal: reads.system }
    await use.moved(asker, by, session, move.from, move.to)
  }
  ctx.on('session-cordis-contract/committed', (tenant, session, _revision, _source, kinds) => {
    const key = `${String(tenant)}/${session}`
    const next = (chains.get(key) ?? Promise.resolve())
      .then(() => tell(tenant, session, kinds))
      .catch(() => undefined)
      .finally(() => chains.get(key) === next && chains.delete(key))
    chains.set(key, next)
  })
}
