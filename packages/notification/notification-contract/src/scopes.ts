import { z } from 'zod'
import {
  contentSchema,
  instantSchema,
  recipientRefSchema,
  sendIdentitySchema,
  sourceNameSchema,
  type BoxedLevel,
  type EventTypeName,
  type Instant,
  type RecipientKind,
  type RecipientRef,
  type SendIdentity,
  type SourceName,
  type TenantId,
} from './values.ts'

/** What a source answers about one of its scopes. A throw or a timeout counts as `unavailable`. */
export type ScopeAdmission = 'open' | 'closed' | 'unavailable'

/** A source whose scopes open and close. A scope is the value a `subject` scope equals; `closing` is one of its types. */
export type SourceScopes = Readonly<{
  closing: EventTypeName
  admit(tenant: TenantId, scope: string): Promise<ScopeAdmission>
}>

const scopeValueSchema = z.string().min(1).max(500)

/** A source closes one of its scopes. `identity` is the closing event's: handing it again is recalled. */
export const scopeClosingSchema = z
  .strictObject({
    identity: sendIdentitySchema,
    scope: scopeValueSchema,
    at: instantSchema,
    content: contentSchema,
  })
  .readonly()
export type ScopeClosingInput = z.input<typeof scopeClosingSchema>

/** A source takes back one recipient's subscriptions on some of its scopes, with no notice. */
export const scopePruneSchema = z
  .strictObject({
    source: sourceNameSchema,
    recipient: recipientRefSchema,
    scopes: z.array(scopeValueSchema).min(1).max(100).readonly(),
  })
  .readonly()
export type ScopePruneInput = z.input<typeof scopePruneSchema>

/** A closed scope as this group records it. The closing event's facts are its send's. */
export type ClosedScope = Readonly<{
  source: SourceName
  scope: string
  event: SendIdentity
  levels: Readonly<Record<RecipientKind, BoxedLevel>>
  closedAt: Instant
}>

/** `event` is the closing event the scope was closed by, which may be an earlier one than was handed. */
export type ScopeClosed = Readonly<{ event: SendIdentity; recipients: readonly RecipientRef[] }>

export type ScopeCloseRefusal = 'not-permitted' | 'not-closable' | 'conflict'
