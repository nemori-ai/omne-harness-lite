import { tenantCodec } from '@omne-harness/legal-identity'
import {
  channelNameSchema,
  type ChannelContribution,
  type ChannelName,
  type DeliveryResult,
} from '@omne-harness/notification-contract'
import type { SessionId, WorkPort, WorkSent, WorkStanding } from '@omne-harness/session-contract'
import { unitInput } from './inputs.ts'
import { NOTIFICATION_INPUT_SOURCE } from './sources.ts'

export const SESSION_INPUT: ChannelName = channelNameSchema.parse('session-input')

const UNKNOWN: DeliveryResult = { kind: 'unknown' }
const refused = (reason: string): DeliveryResult => ({ kind: 'failed', reason, retryable: false })

/** A unit that is not there, or not known to be, is sent again as the same unit. */
function resultOf(sent: WorkSent): DeliveryResult {
  if (sent.kind === 'arrived') return { kind: 'delivered' }
  return sent.kind === 'refused' ? refused(`session-${sent.reason}`) : UNKNOWN
}

/** A turn is in progress, or the last one handed off and the next is about to go on with its work. */
const inHand = ({ stands, work }: Extract<WorkStanding, { kind: 'work' }>): boolean =>
  stands === 'running' ||
  (stands === 'waiting' && work.goingOn !== undefined && work.awaitingPerson !== true)

/** The channel that puts a delivery unit into the work of an entrusted agent. The address is the session of the agent. */
export function sessionInputChannel({
  work,
  minIntervalMs,
}: Readonly<{
  work: Pick<WorkPort, 'send' | 'standing'>
  minIntervalMs: number
}>): ChannelContribution {
  return {
    async busy({ tenant, recipient, address }) {
      const legal = tenantCodec.parse(tenant)
      if (recipient.kind !== 'agent' || !legal.ok) return 'unknown'
      const at = await work.standing({ tenant: legal.value, session: address as SessionId })
      return at.kind === 'work' ? inHand(at) : 'unknown'
    },
    name: SESSION_INPUT,
    label: '会话输入',
    address: { hint: '一个会话的标识', accepts: address => address !== '' },
    leavesSystem: false,
    defaultMinIntervalMs: minIntervalMs,
    async deliver({ tenant, recipient, address, unit }) {
      if (recipient.kind !== 'agent') return refused('not-an-agent')
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return refused('invalid-tenant')
      return resultOf(
        await work.send({
          tenant: legal.value,
          session: address as SessionId,
          source: NOTIFICATION_INPUT_SOURCE,
          request: unit.id,
          input: id => unitInput(unit, id),
        }),
      )
    },
  }
}
