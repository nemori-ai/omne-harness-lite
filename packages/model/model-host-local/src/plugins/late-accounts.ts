// The late accounts of a call whose delivery to the consumer is not closed: which they are, by the
// durable record of each dispatch, and the confirmation once the consumer saved or refused one.
import type { TenantId } from '@omne-harness/legal-identity'
import {
  accountUndelivered,
  type AccountClosure,
  type DispatchId,
  type ModelCallId,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import type { ModelCommands } from '@omne-harness/model-contract/provider'
import { tenantCodec } from '@omne-harness/legal-identity'
import { savedResultOf } from './push-custody.ts'
import type { ResultPushRecord, RuntimeEvent } from './runtime.ts'

type Access = Readonly<{ principal: unknown; tenant: TenantId }>

export type LateAccountsInput = Readonly<{
  commands: Pick<ModelCommands<unknown>, 'dispatches' | 'confirmAccount'>
  report(event: RuntimeEvent): void
  operation(): ModelOperationId
  /** The places of the late accounts the push holds, by key, with their tenant. */
  reservations: Map<string, string>
  maxPendingPerTenant: number
  hold(
    target: Target,
    dispatch: DispatchId,
    revision: string,
    reservation: string,
  ): Promise<boolean>
}>

export type UndeliveredAccount = Readonly<{ dispatch: DispatchId; revision: string }>
type Target = Readonly<{ tenant: TenantId; call: ModelCallId }>

/** The places a tenant's late accounts take now. */
export function pendingOf(reservations: ReadonlyMap<string, string>, tenant: string): number {
  let count = 0
  for (const owner of reservations.values()) if (owner === tenant) count += 1
  return count
}

function carries(record: ResultPushRecord | undefined, item: UndeliveredAccount): boolean {
  return (
    record?.result?.delivery.accounts.some(
      held => held.dispatch === item.dispatch && held.account?.revision === item.revision,
    ) === true
  )
}

export function createLateAccounts(input: LateAccountsInput) {
  const late = {
    async undelivered(call: ModelCallId, access: Access): Promise<readonly UndeliveredAccount[]> {
      const records = await input.commands.dispatches({ ...access, call })
      if ('failure' in records) return []
      return records.ok.flatMap(record =>
        accountUndelivered(record) && record.account !== null
          ? [{ dispatch: record.dispatch, revision: record.account.revision }]
          : [],
      )
    },
    async confirm(
      access: Access,
      call: ModelCallId,
      account: UndeliveredAccount,
      closure: AccountClosure,
    ): Promise<void> {
      const reply = await input.commands.confirmAccount({
        ...access,
        call,
        operation: input.operation(),
        ...account,
        closure,
      })
      if ('failure' in reply)
        input.report({ kind: 'late-account-unconfirmed', failure: reply.failure.kind })
    },
    // Confirms what the acknowledged result carried and holds the rest again. False when the tenant
    // had no place left for one of them, which is then left for a later wake.
    async redeliver(
      target: Target,
      access: Access,
      record: ResultPushRecord | undefined,
    ): Promise<boolean> {
      const tenant = tenantCodec.encode(target.tenant)
      if (!tenant.ok) return true
      const saved = record?.acknowledgement === 'acknowledged' ? savedResultOf(record) : null
      let all = true
      for (const item of await late.undelivered(target.call, access))
        if (saved !== null && carries(record, item))
          await late.confirm(access, target.call, item, { kind: 'saved', receipt: saved.evidence })
        else if (!(await holdAgain(target, tenant.value, item))) all = false
      return all
    },
  }
  async function holdAgain(
    target: Target,
    tenant: string,
    item: UndeliveredAccount,
  ): Promise<boolean> {
    const reservation = JSON.stringify([tenant, 'again', item.dispatch])
    const { reservations } = input
    if (reservations.has(reservation)) return true
    if (pendingOf(reservations, tenant) >= input.maxPendingPerTenant) return false
    reservations.set(reservation, tenant)
    if (!(await input.hold(target, item.dispatch, item.revision, reservation)))
      reservations.delete(reservation)
    return true
  }
  return late
}
