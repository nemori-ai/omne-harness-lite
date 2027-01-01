import type { DeliveryResult, DeliveryUnit } from './delivery-model.ts'
import type { AttributeDeclaration } from './filter.ts'
import type { SourcePull } from './pull.ts'
import type { SourceScopes } from './scopes.ts'
import type {
  ChannelName,
  EventTypeName,
  Level,
  RecipientKind,
  RecipientRef,
  SourceName,
  TenantId,
} from './values.ts'

export type SubjectRule = Readonly<{
  presence: 'none' | 'optional' | 'required'
  hint: string
  agent?: true
  /** A pure check of the notation. Absent: every non-empty string is accepted. */
  accepts?: (subject: string) => boolean
}>

export type EventTypeDeclaration = Readonly<{
  name: EventTypeName
  label: string
  /** Written for a model that decides whether to subscribe. */
  description: string
  /** `standing`: a state the source owns and publishes; `binding` is its opaque reference. It never arrives by a send. */
  kind: Readonly<{ kind: 'event' }> | Readonly<{ kind: 'standing'; binding: string }>
  subject: SubjectRule
  subscribable: readonly RecipientKind[]
  /** Which kinds of recipient a send may name. Empty: naming is not allowed. */
  nameable: readonly RecipientKind[]
  defaults: Readonly<Record<RecipientKind, Level>>
  external: boolean
  attributes?: readonly AttributeDeclaration[]
}>

export type SourceDeclaration = Readonly<{
  name: SourceName
  label: string
  types: readonly EventTypeDeclaration[]
  pull?: SourcePull
  pullEveryMs?: number
  scopes?: SourceScopes
}>

export type SourceLookup =
  | Readonly<{ kind: 'registered'; declaration: SourceDeclaration }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unreadable' }>

export function findEventType(
  declaration: SourceDeclaration,
  name: EventTypeName,
): EventTypeDeclaration | null {
  return declaration.types.find(type => type.name === name) ?? null
}

export function subjectAccepted(rule: SubjectRule, subject: string | null): boolean {
  if (subject === null) return rule.presence !== 'required'
  if (rule.presence === 'none') return false
  return rule.accepts === undefined || rule.accepts(subject)
}

/** The part of a declaration that crosses into a storage transaction: data only. */
export type EventTypeFacts = Readonly<{
  defaults: Readonly<Record<RecipientKind, Level>>
  external: boolean
}>

export type ChannelAddressRule = Readonly<{
  hint: string
  accepts: (address: string) => boolean | Promise<boolean>
}>

export type ChannelDelivery = Readonly<{
  principal: unknown
  tenant: TenantId
  recipient: RecipientRef
  address: string
  unit: DeliveryUnit
}>

export type ChannelPlace = Pick<ChannelDelivery, 'tenant' | 'recipient' | 'address'>

export type ChannelContribution = Readonly<{
  name: ChannelName
  label: string
  address: ChannelAddressRule
  leavesSystem: boolean
  drawsStanding?: true
  defaultMinIntervalMs: number
  busy?(place: ChannelPlace): Promise<boolean | 'unknown'>
  /** Calling it again with the same `unit.id` must not produce a second effect. */
  deliver(delivery: ChannelDelivery): Promise<DeliveryResult>
}>

export type ChannelLookup =
  | Readonly<{ kind: 'registered'; channel: ChannelContribution }>
  | Readonly<{ kind: 'absent' }>
