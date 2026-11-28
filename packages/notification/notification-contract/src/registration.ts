import type { ChannelContribution, SourceDeclaration } from './declarations.ts'
import type { DeliveryResult } from './delivery-model.ts'
import { channelNameSchema, eventTypeNameSchema, sourceNameSchema } from './values.ts'

export class NotificationRegistrationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotificationRegistrationError'
  }
}

/** A source declaration as a reader is given it. It throws on a name that is not a source's or an event type repeated or misnamed. */
export function admitSource(declaration: SourceDeclaration): SourceDeclaration {
  if (!sourceNameSchema.safeParse(declaration.name).success)
    throw new NotificationRegistrationError(`invalid source name: ${String(declaration.name)}`)
  const names = new Set<string>()
  for (const type of declaration.types) {
    if (!eventTypeNameSchema.safeParse(type.name).success || names.has(type.name))
      throw new NotificationRegistrationError(
        `invalid or repeated event type in ${declaration.name}: ${String(type.name)}`,
      )
    names.add(type.name)
  }
  return declaration
}

export const CHANNEL_WITHDRAWN: DeliveryResult = Object.freeze({
  kind: 'failed',
  reason: 'channel-withdrawn',
  retryable: true,
})

/** A channel as it is offered while registered: `close` takes no new delivery and settles when none is in flight. */
export type HeldChannel = Readonly<{ offered: ChannelContribution; close(): Promise<void> }>

export function holdChannel(channel: ChannelContribution): HeldChannel {
  if (!channelNameSchema.safeParse(channel.name).success)
    throw new NotificationRegistrationError(`invalid channel name: ${String(channel.name)}`)
  let open = true
  const flights = new Set<Promise<unknown>>()
  let closing: Promise<void> | undefined
  const offered: ChannelContribution = Object.freeze({
    ...channel,
    deliver(delivery) {
      if (!open) return Promise.resolve(CHANNEL_WITHDRAWN)
      const flight = (async () => channel.deliver(delivery))()
      const landed = () => void flights.delete(flight)
      flights.add(flight)
      flight.then(landed, landed)
      return flight
    },
  })
  return {
    offered,
    close() {
      open = false
      closing ??= Promise.allSettled(flights).then(() => undefined)
      return closing
    },
  }
}
