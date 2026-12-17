import { holdChannel, type ChannelContribution } from '@omne-harness/notification-contract'
import { CHANNELS_CALLER } from '@omne-harness/notification-cordis-contract/cordis'
import type { GuestForm } from '@omne-harness/plugin-host-local'
import { callerBound } from '@omne-harness/plugin-protocol'

/** How the code of a plugin becomes a channel: each delivery opens the ports of the principal it is made as, and the channel is held as one of the deployment is, so its deliveries settle before it leaves. */
export const channelGuestForm: GuestForm = (made, context) => {
  const channel =
    typeof made === 'object' && made !== null ? (made as ChannelContribution) : undefined
  if (channel === undefined || typeof channel.deliver !== 'function')
    throw new TypeError(
      'the code gives { name, label, address, leavesSystem, defaultMinIntervalMs, deliver }',
    )
  if (channel.name !== context.key)
    throw new TypeError(`the name of the channel is not its key ${JSON.stringify(context.key)}`)
  const bound = callerBound(channel, CHANNELS_CALLER, context.bind) as ChannelContribution
  const held = holdChannel(bound)
  return { ...held.offered, close: held.close }
}

export const CHANNELS_GIVES =
  '{ name: the key, label, address: { hint, accepts(address) }, leavesSystem, defaultMinIntervalMs, deliver({ principal, tenant, recipient, address, unit, ports }) }. unit.body is either { kind: "single", entry: { title, body, locator } } or { kind: "digest", listed: [{ title, body, locator }] } (read titles from unit.body.kind === "single" ? [unit.body.entry.title] : (unit.body.listed ?? []).map(e => e.title), not unit.title). deliver answers { kind: "delivered" } or { kind: "failed", reason, retryable }; it reaches out only through ports.outbound. Adding a delivery destination for the person is an owner-only settings action in the desktop app, not an agent tool call.'
