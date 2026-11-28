import { holdChannel, type ChannelContribution } from '@omne-harness/notification-contract'
import type { GuestForm } from '@omne-harness/plugin-host-local'

/** How the code of a plugin becomes a channel: held as a channel of the deployment is, so its deliveries settle before it leaves. */
export const channelGuestForm: GuestForm = (made, context) => {
  const channel =
    typeof made === 'object' && made !== null ? (made as ChannelContribution) : undefined
  if (channel === undefined || typeof channel.deliver !== 'function')
    throw new TypeError(
      'the code gives { name, label, address, leavesSystem, defaultMinIntervalMs, deliver }',
    )
  if (channel.name !== context.key)
    throw new TypeError(`the name of the channel is not its key ${JSON.stringify(context.key)}`)
  const held = holdChannel(channel)
  return { ...held.offered, close: held.close }
}

export const CHANNELS_GIVES =
  '{ name: the key, label, address: { hint, accepts(address) }, leavesSystem, defaultMinIntervalMs, deliver({ unit }) }. deliver answers { kind: delivered } or a failure; a channel that leaves lets its deliveries in flight settle first.'
