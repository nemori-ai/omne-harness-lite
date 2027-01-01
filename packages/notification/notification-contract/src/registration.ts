import { z } from 'zod'
import type { ChannelContribution, SourceDeclaration } from './declarations.ts'
import type { DeliveryResult } from './delivery-model.ts'
import { channelNameSchema, eventTypeNameSchema, levelSchema, sourceNameSchema } from './values.ts'

export class NotificationRegistrationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotificationRegistrationError'
  }
}

function namesProblem(declaration: SourceDeclaration): string | null {
  if (!sourceNameSchema.safeParse(declaration.name).success)
    return `invalid source name: ${String(declaration.name)}`
  const names = new Set<string>()
  for (const type of declaration.types) {
    if (!eventTypeNameSchema.safeParse(type.name).success || names.has(type.name))
      return `invalid or repeated event type in ${declaration.name}: ${String(type.name)}`
    names.add(type.name)
  }
  const closing = declaration.scopes?.closing
  if (closing !== undefined && !names.has(closing))
    return `the closing type of ${declaration.name} is not one of its types: ${String(closing)}`
  return null
}

/** A source declaration as a reader is given it. It throws on a name that is not a source's or an event type repeated or misnamed. */
export function admitSource(declaration: SourceDeclaration): SourceDeclaration {
  const problem = namesProblem(declaration)
  if (problem !== null) throw new NotificationRegistrationError(problem)
  return declaration
}

const fn = z.custom<(...args: never[]) => unknown>(value => typeof value === 'function')
const recipientKinds = z.array(z.enum(['person', 'agent']))
const eventTypeShape = z.object({
  name: z.string(),
  label: z.string(),
  description: z.string(),
  kind: z.union([
    z.object({ kind: z.literal('event') }),
    z.object({ kind: z.literal('standing'), binding: z.string() }),
  ]),
  subject: z.object({
    presence: z.enum(['none', 'optional', 'required']),
    hint: z.string(),
    agent: z.literal(true).optional(),
    accepts: fn.optional(),
  }),
  subscribable: recipientKinds,
  nameable: recipientKinds,
  defaults: z.object({ person: levelSchema, agent: levelSchema }),
  external: z.boolean(),
})
const sourceShape = z
  .object({
    name: z.string(),
    label: z.string(),
    types: z.array(eventTypeShape),
    pull: fn.optional(),
    pullEveryMs: z.number().int().positive().optional(),
    scopes: z.object({ closing: z.string(), admit: fn }).optional(),
  })
  .refine(source => (source.pull === undefined) === (source.pullEveryMs === undefined), {
    message: 'pull and pullEveryMs come together',
    path: ['pull'],
  })
const channelShape = z.object({
  name: channelNameSchema,
  label: z.string(),
  address: z.object({ hint: z.string(), accepts: fn }),
  leavesSystem: z.boolean(),
  drawsStanding: z.literal(true).optional(),
  defaultMinIntervalMs: z.number().nonnegative(),
  deliver: fn,
})

function shapeProblem(shape: z.ZodType, value: unknown): string | null {
  const parsed = shape.safeParse(value)
  if (parsed.success) return null
  const [issue] = parsed.error.issues
  return `${issue?.path.map(String).join('.') ?? ''}: ${issue?.message ?? 'does not hold'}`
}

/** What does not hold in something put as a source, or null: a reader takes no source that does not hold. */
export function sourceProblem(declaration: unknown): string | null {
  const shape = shapeProblem(sourceShape, declaration)
  return shape === null ? namesProblem(declaration as SourceDeclaration) : `not a source: ${shape}`
}

/** What does not hold in something put as a channel, or null: a reader takes no channel that does not hold. */
export function channelProblem(channel: unknown): string | null {
  const shape = shapeProblem(channelShape, channel)
  return shape === null ? null : `not a channel: ${shape}`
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
