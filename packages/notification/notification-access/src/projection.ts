import {
  readJsonText,
  writeJsonText,
  type JsonLimits,
  type JsonValue,
} from '@omne-harness/json-text'
import { tenantCodec, type TenantId as LegalTenantId } from '@omne-harness/legal-identity'
import { encodeInstant, parseInstant, type Instant } from '@omne-harness/utc-instant'
import type {
  CatalogChannel,
  CatalogSource,
  Cause,
  DestinationView,
  Filter,
  Marks,
  NotificationSummary,
  StandingEntry,
  NotificationView,
  StrategyReading,
  Subscription,
} from '@omne-harness/notification-contract'
import type {
  NotificationChannelBody,
  NotificationDestinationBody,
  NotificationFilterBody,
  NotificationSourceBody,
  NotificationStandingBody,
  NotificationStrategyBody,
  NotificationSubscriptionBody,
  NotificationSummaryBody,
  NotificationViewBody,
} from '@omne-harness/notification-protocol'

const SECONDS = '0000-00-00T00:00:00'

/** The domain keeps instants as text; the protocol carries them as instants. */
export function instantOf(text: string): Instant {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new TypeError('notification-access: the domain kept an invalid instant')
  return parsed.value
}

/** Milliseconds, as the domain writes instants. A finer instant stays finer, and the domain refuses it. */
export function instantText(instant: Instant): string {
  const text = encodeInstant(instant)
  const fraction = text.slice(SECONDS.length + 1, -1)
  return `${text.slice(0, SECONDS.length)}.${fraction.replace(/0+$/u, '').padEnd(3, '0')}Z`
}

export function tenantTextOf(tenant: LegalTenantId): string {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new TypeError('notification-access: tenant is not a minted TenantId')
  return encoded.value
}

export function marksOf(marks: Marks): NotificationSummaryBody['marks'] {
  const { seenAt, resolved, supersededBy, snoozedUntil } = marks
  return {
    seenAt: seenAt === null ? null : instantOf(seenAt),
    resolved: resolved === null ? null : { how: resolved.how, at: instantOf(resolved.at) },
    supersededBy:
      supersededBy === null ? null : { source: supersededBy.source, event: supersededBy.eventId },
    snoozedUntil: snoozedUntil === null ? null : instantOf(snoozedUntil),
  }
}

/** The protocol lists a filter's conditions one per attribute; the domain keys them by attribute. */
export function filterBodyOf(filter: Filter): NotificationFilterBody {
  return Object.entries(filter)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([attribute, condition]) =>
      'equals' in condition
        ? { attribute, equals: condition.equals }
        : { attribute, in: [...condition.in] },
    )
}

/** Null when one attribute has two conditions: the protocol cannot say which one is meant. */
export function filterOf(body: NotificationFilterBody): Filter | null {
  if (new Set(body.map(each => each.attribute)).size !== body.length) return null
  return Object.fromEntries(body.map(({ attribute, ...condition }) => [attribute, condition]))
}

const withFilter = (filter: Filter | undefined): { filter?: NotificationFilterBody } =>
  filter === undefined ? {} : { filter: filterBodyOf(filter) }

function causeOf(cause: Cause): NotificationSummaryBody['cause'] {
  if (cause.kind !== 'subscription') return cause
  const { scope, filter, note } = cause
  return { kind: 'subscription', scope, ...withFilter(filter), note }
}

export function summaryOf(summary: NotificationSummary): NotificationSummaryBody {
  const { identity, recipient, sequence, type, title, level, cause, acceptedAt, marks, external } =
    summary
  const { subject, replaceKey, place } = summary
  return {
    source: identity.source,
    event: identity.eventId,
    recipient,
    sequence,
    type,
    title,
    level,
    cause: causeOf(cause),
    acceptedAt: instantOf(acceptedAt),
    marks: marksOf(marks),
    external,
    subject,
    replaceKey,
    place,
  }
}

export function standingOf(entry: StandingEntry): NotificationStandingBody {
  const { id, source, type, subject, title, locator, since, level, place = null } = entry
  return { id, source, type, subject, title, locator, since: instantOf(since), level, place }
}

export function viewOf(view: NotificationView): NotificationViewBody {
  const { subject, at, body, locator } = view
  return { ...summaryOf(view), subject, at: instantOf(at), body, locator }
}

/** Who made a subscription, as a schedule's author is shown: an agent by its session. */
function creatorOf(creator: Subscription['creator']): NotificationSubscriptionBody['creator'] {
  return creator.kind === 'agent'
    ? { kind: 'agent', session: creator.originatingSessionRef, call: creator.originatingCallRef }
    : { kind: creator.kind }
}

export function subscriptionOf(subscription: Subscription): NotificationSubscriptionBody {
  const { term, filter, ...rest } = subscription
  return {
    ...rest,
    ...withFilter(filter),
    term: term.kind === 'until' ? { kind: 'until', at: instantOf(term.at) } : term,
    creator: creatorOf(subscription.creator),
  }
}

export function destinationOf(destination: DestinationView): NotificationDestinationBody {
  const { blockedSince } = destination
  return { ...destination, blockedSince: blockedSince === null ? null : instantOf(blockedSince) }
}

export function sourceOf(source: CatalogSource): NotificationSourceBody {
  return {
    name: source.name,
    label: source.label,
    types: source.types.map(type => ({
      name: type.name,
      label: type.label,
      description: type.description,
      kind: type.kind,
      subject: { presence: type.subject.presence, hint: type.subject.hint },
      subscribable: [...type.subscribable],
      nameable: [...type.nameable],
      defaults: { person: type.defaults.person, agent: type.defaults.agent },
      external: type.external,
      ...(type.attributes === undefined
        ? {}
        : {
            attributes: type.attributes.map(({ name, label, atSource }) => ({
              name,
              label,
              atSource,
            })),
          }),
    })),
  }
}

export function channelOf(channel: CatalogChannel): NotificationChannelBody {
  const { name, label, leavesSystem, addressHint } = channel
  return { name, label, leavesSystem, addressHint }
}

const WIDE: JsonLimits = {
  maxBytes: 16_777_216,
  maxDepth: 256,
  maxItems: 1_000_000,
  maxMembers: 100_000,
  maxStringLength: 16_777_216,
  maxNumberLength: 1_000,
}

function treeOf(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), WIDE)
  if (read.kind !== 'ok') throw new TypeError('notification-access: params are not JSON')
  return read.value
}

export const plainOf = (value: JsonValue): unknown => JSON.parse(writeJsonText(value))

export function strategyOf({
  chosen,
  effective,
  focus,
  ceiling,
  failure,
}: StrategyReading): NotificationStrategyBody {
  const { kind, params, revision, since } = effective
  return {
    chosen: chosen === null ? null : { kind: chosen.kind, params: treeOf(chosen.params) },
    effective: { kind, params: treeOf(params), revision, since: instantOf(since) },
    focus,
    ceiling: ceiling === null ? null : { windowMs: ceiling.windowMs, max: ceiling.max },
    failure:
      failure === null
        ? null
        : { kind: failure.kind, reason: failure.reason, at: instantOf(failure.at) },
  }
}
