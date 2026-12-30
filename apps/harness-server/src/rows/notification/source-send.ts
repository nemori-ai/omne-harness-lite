import {
  BODY_CEILING,
  type Attributes,
  tenantIdSchema,
  type NotificationSending,
  type RecipientRef,
  type SendRequestInput,
  type SourceName,
} from '@omne-harness/notification-contract'

const TITLE_MAX = 200
const clip = (text: string, max: number) => Array.from(text).slice(0, max).join('')

/** One event a source of the release hands to Notification as itself, in plain values. */
export type SourceEvent = Readonly<{
  tenant: string
  source: SourceName
  /** The same event handed again is recalled by this, not sent twice. */
  eventId: string
  type: string
  subject: string | null
  /** The conversation it belongs to; where it is shown, not who gets it. */
  place?: string | null
  at: string
  title: string
  body: string
  locator: Readonly<{ kind: string; ref: string }> | null
  named: readonly RecipientRef[]
  alsoAbout?: readonly string[]
  attributes?: Attributes
}>

export type SourceSendAnswer =
  | Readonly<{ kind: 'taken'; ref: string }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable' | 'unknown' }>

export function sourceRequest(event: SourceEvent): SendRequestInput {
  const { tenant, source, eventId, type, subject, at, locator, named } = event
  const { place = null, alsoAbout, attributes } = event
  return {
    identity: { tenant, source, eventId },
    event: {
      type,
      subject,
      place,
      ...(alsoAbout === undefined || alsoAbout.length === 0 ? {} : { alsoAbout: [...alsoAbout] }),
      ...(attributes === undefined || Object.keys(attributes).length === 0 ? {} : { attributes }),
      at,
      content: {
        title: clip(event.title, TITLE_MAX),
        body: clip(event.body, BODY_CEILING),
        locator,
      },
      replaceKey: null,
      renotify: false,
      named: [...named],
      origin: null,
    },
  }
}

/** Sends as the system under the source's own name, to the tenant the event names. Taken means it is in the inboxes. */
export async function sendAsSource(
  sending: NotificationSending | undefined,
  event: SourceEvent,
): Promise<SourceSendAnswer> {
  const tenant = tenantIdSchema.safeParse(event.tenant)
  if (!tenant.success) return { kind: 'refused', reason: 'not-a-tenant' }
  if (sending === undefined) return { kind: 'unavailable' }
  const context = {
    tenant: tenant.data,
    subject: null,
    actor: { kind: 'system', source: event.source },
  }
  const answer = await sending
    .send(context as never, sourceRequest(event))
    .catch(() => ({ kind: 'unknown' }) as const)
  if (answer.kind === 'done') return { kind: 'taken', ref: event.eventId }
  if (answer.kind === 'refused') return { kind: 'refused', reason: String(answer.reason) }
  return { kind: answer.kind === 'basis-unavailable' ? 'unavailable' : 'unknown' }
}
