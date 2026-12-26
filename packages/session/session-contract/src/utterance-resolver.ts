import type { Message } from '@omne-harness/message'
import type { InputId, SessionAccess, SessionOperationId } from './identity.ts'
import type { InputSourceName } from './input-sources.ts'
import type { HeldMention, MentionRefusal, MentionSpan, SettledMentions } from './mentions.ts'
import type { TenantId } from '@omne-harness/legal-identity'

/** What the sender was shown of its own words: the command at the head, if any, and the names it referenced. */
export type SenderView = Readonly<{ command: string | null; references: readonly string[] }>

export type PointedAt = Readonly<{
  byPerson: boolean
  /** Where in the words they stand: nothing in there is a name or a command. */
  spans: readonly MentionSpan[]
  settle(): Promise<SettledMentions>
}>

/** One utterance of a member to resolve: its words as brought, what the sender saw of them, and whose they are. */
export type Utterance<P> = Readonly<{
  original: Message
  seen: SenderView | null
  pointed?: PointedAt
  source: InputSourceName
  request: Readonly<{ input: InputId; operation: SessionOperationId }>
  access: SessionAccess<P>
}>

/** What a command asks to be done: an operation of a protocol with its fields, or why its arguments cannot be taken. */
export type OperationAsked =
  | Readonly<{
      protocol: Readonly<{ name: string; major: number }>
      operation: string
      fields: Readonly<Record<string, unknown>>
    }>
  | Readonly<{ invalid: string }>

/** A command that asks for an operation: its name and the arguments as written, and what it asks. */
export type OperationRequest = Readonly<{ name: string; args: string; asked: OperationAsked }>

/** An input carries on with its effective content; an operation is handed back to be done as itself; a refusal is not queued. */
export type Resolution =
  | Readonly<{ kind: 'input'; effective: Message; mentions?: readonly HeldMention[] }>
  | (Readonly<{ kind: 'operation' }> & OperationRequest)
  | Readonly<{ kind: 'refused'; reason: string; mention?: MentionRefusal }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type UtteranceResolver<P> = Readonly<{
  name: string
  resolve(utterance: Utterance<P>): Promise<Resolution>
}>

/** `current` reads for the tenant whose input it is; two resolvers there answer null, as none. */
export type UtteranceResolverRegistry<P> = Readonly<{
  register(resolver: UtteranceResolver<P>): () => void
  current(tenant: TenantId): UtteranceResolver<P> | null
}>

export function checkedResolver<P>(resolver: UtteranceResolver<P>): UtteranceResolver<P> {
  if (typeof resolver?.resolve !== 'function') throw new TypeError('a resolver resolves')
  return resolver
}

export function createUtteranceResolverRegistry<P>(): UtteranceResolverRegistry<P> {
  let held: readonly Readonly<{ resolver: UtteranceResolver<P> }>[] = []
  return Object.freeze({
    register(resolver: UtteranceResolver<P>) {
      const mine = { resolver: checkedResolver(resolver) }
      held = [...held, mine]
      return () => {
        held = held.filter(each => each !== mine)
      }
    },
    current: () => (held.length === 1 ? held[0]!.resolver : null),
  })
}
