import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  channelNameSchema,
  type ChannelContribution,
  type ChannelName,
  type DeliveryResult,
} from '@omne-harness/notification-contract'
import {
  sourceRequestIdentities,
  type SessionFailure,
  type SessionId,
  type SessionOperationId,
} from '@omne-harness/session-contract'
import { unitInput, type Ordinary } from './inputs.ts'
import { NOTIFICATION_INPUT_SOURCE } from './sources.ts'

export const SESSION_INPUT: ChannelName = channelNameSchema.parse('session-input')

/** The answer of Session's intake. `unknown`: it is not known whether the input was committed. */
export type Accepted = Readonly<{ ok: unknown }> | Readonly<{ failure: SessionFailure }> | 'unknown'

export type SessionIntake = Readonly<{
  /** Made as the system principal of notifications. Undefined: Session is not there now. */
  accept(
    input: Readonly<{
      tenant: TenantId
      session: SessionId
      operation: SessionOperationId
      value: Ordinary
    }>,
  ): Promise<Accepted>
}>

const UNKNOWN: DeliveryResult = { kind: 'unknown' }
const refused = (reason: string): DeliveryResult => ({ kind: 'failed', reason, retryable: false })

/** Whether Session committed nothing and may commit it later, or it is not known: the same unit is sent again. */
const OPEN = new Set<SessionFailure['kind']>(['commit-unknown', 'unavailable', 'quarantined'])

function resultOf(answer: Accepted): DeliveryResult {
  if (answer === 'unknown') return UNKNOWN
  if ('ok' in answer) return { kind: 'delivered' }
  return OPEN.has(answer.failure.kind) ? UNKNOWN : refused(`session-${answer.failure.kind}`)
}

/** Whether the session runs a turn now. Undefined: not known now. */
export type SessionRunning = (tenant: TenantId, session: SessionId) => Promise<boolean | undefined>

function busyOf(running: SessionRunning): NonNullable<ChannelContribution['busy']> {
  return async ({ tenant, recipient, address }) => {
    const legal = tenantCodec.parse(tenant)
    if (recipient.kind !== 'agent' || !legal.ok) return 'unknown'
    try {
      return (await running(legal.value, address as SessionId)) ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }
}

/** The channel that puts a delivery unit into the session of an entrusted agent. The address is that session. */
export function sessionInputChannel(
  deps: Readonly<{ intake: SessionIntake; minIntervalMs: number; running?: SessionRunning }>,
): ChannelContribution {
  return {
    ...(deps.running === undefined ? {} : { busy: busyOf(deps.running) }),
    name: SESSION_INPUT,
    label: '会话输入',
    address: { hint: '一个会话的标识', accepts: address => address !== '' },
    leavesSystem: false,
    defaultMinIntervalMs: deps.minIntervalMs,
    async deliver({ tenant, recipient, address, unit }) {
      if (recipient.kind !== 'agent') return refused('not-an-agent')
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return refused('invalid-tenant')
      const session = address as SessionId
      const request = unit.id
      const source = NOTIFICATION_INPUT_SOURCE
      const ids = sourceRequestIdentities({ tenant: legal.value, source, request, session })
      const value = unitInput(unit, ids.input)
      return resultOf(
        await deps.intake.accept({ tenant: legal.value, session, operation: ids.accept, value }),
      )
    },
  }
}
