import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  SESSION_EXECUTION_SESSION_HANDLER,
  SESSION_READ_PROTOCOL,
  readSessionExecution,
} from '@omne-harness/session-storage-sql/participants'
import {
  sessionDomainOf,
  type DomainRef,
  type HeldEpoch,
  type HeldFile,
  type HoldDomain,
  type SqlStorage,
  type TenantDomainLookup,
} from '@omne-harness/sql-contract'
import { unitEvidenceOf } from '../../contact-evidence.ts'
import { unitPeersOf } from '@omne-harness/sqlite-provider/cordis'
import { announceToParent } from '../../parent-channel.ts'

/** The unit of one execution slot: a worker holds it for as long as it reaches the storage service. */
export function slotUnitOf(slot: string): DomainRef {
  return { scope: { kind: 'system' }, transactionDomain: `unit/slot/${slot}` }
}

/** In a worker: claims the unit of its execution slot and gives the entry what this process holds, so that
 *  it proves lost contact for its own units only. In a process that holds as nobody this does nothing. */
export async function bindUnitEvidence(
  ctx: Context,
  input: Readonly<{ storage: SqlStorage; slot: string; tenantDomains: TenantDomainLookup }>,
): Promise<void> {
  const evidence = unitEvidenceOf(ctx)
  const { hold, holding, heldFile } = input.storage as {
    hold?: HoldDomain
    holding?: HeldEpoch
    heldFile?: HeldFile
  }
  if (evidence === undefined || hold === undefined || holding === undefined) return
  const slot = slotUnitOf(input.slot)
  const logger = ctx.logger('session-storage')
  const claim = async (): Promise<void> => {
    const answer = await hold(slot)
    if (answer.kind !== 'opened')
      logger.warn(
        `execution slot ${input.slot}: the unit is ${answer.kind === 'held' ? `held by ${answer.owner}` : 'not reachable'}`,
      )
  }
  let claiming: Promise<void> | undefined
  const unbind = evidence.bind({
    holding,
    ...(heldFile === undefined ? {} : { file: heldFile }),
    slot,
    reclaimSlot: () => {
      claiming ??= claim()
        .catch(() => undefined)
        .finally(() => {
          claiming = undefined
        })
    },
    sessionOf: async about => {
      const tenant = tenantCodec.encode(about.tenant as TenantId)
      if (!tenant.ok) return undefined
      const found = await input.tenantDomains.lookup({ tenant: tenant.value })
      if (found.kind !== 'ready') return undefined
      const read = await readSessionExecution(input.storage, {
        domain: found.domain,
        handler: SESSION_EXECUTION_SESSION_HANDLER,
        protocol: SESSION_READ_PROTOCOL,
        tenant: tenant.value,
        execution: about.execution,
      })
      if (read.kind !== 'row' || read.row === null) return undefined
      return {
        scope: { kind: 'tenant', tenant: tenant.value },
        transactionDomain: sessionDomainOf(tenant.value, read.row.session),
      }
    },
  })
  ctx.effect(() => unbind, 'session-storage.unit-evidence')
  await claim()
}

type Pending<I, T> = (input: I) => Promise<T>

/** In a worker: the pending sessions of a tenant that this process does not hold are told to the daemon, with the
 *  owner the ledger keeps for each, so a session whose owner has not started again goes back to it. */
export function tellingUnheld<
  I extends Readonly<{ tenant: TenantId }>,
  T extends
    | Readonly<{ ok: Readonly<{ sessions: readonly string[] }> }>
    | Readonly<{ failure: unknown }>,
>(
  storage: SqlStorage,
  pending: Pending<I, T>,
  tell:
    | ((units: readonly string[], owners: Readonly<Record<string, string>>) => void)
    | null = process.send === undefined
    ? null
    : (units, owners) => announceToParent({ announce: 'unheld', units, owners }),
): Pending<I, T> {
  const { holding } = storage as { holding?: HeldEpoch }
  if (holding === undefined || tell === null) return pending
  return async input => {
    const answer = await pending(input)
    const tenant = tenantCodec.encode(input.tenant)
    if (!('ok' in answer) || !tenant.ok) return answer
    const scope = { kind: 'tenant', tenant: tenant.value } as const
    const units: string[] = []
    const owners: Record<string, string> = {}
    for (const session of answer.ok.sessions) {
      const domain = { scope, transactionDomain: sessionDomainOf(tenant.value, session) }
      if (holding(domain) !== undefined) continue
      const unit = `${tenant.value.toLowerCase()}/${session}`
      units.push(unit)
      const kept = await unitPeersOf(storage)?.holderOf(domain)
      if (typeof kept?.owner === 'string') owners[unit] = kept.owner
    }
    if (units.length > 0) tell(units, owners)
    return answer
  }
}
