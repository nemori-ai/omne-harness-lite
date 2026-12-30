import {
  instantSchema,
  TIERED_KIND,
  type CatalogSource,
  type Marks,
  type NotificationSummary,
  type StrategyReading,
  type Subscription,
} from '@omne-harness/notification-contract'
import { fail } from '@omne-harness/operation-result'
import { argumentProblems } from '@omne-harness/tool-contract/provider'
import type { BoundNotifications, Reached } from './port.ts'
import type { ArgumentsOf, NotificationsCommandName } from './protocol.ts'
import { strategyRefusalOf } from './refusals.ts'
import { answered, reading, silent, unsettled, writing, type Answer } from './results.ts'

const resolutionOf = (marks: Marks) =>
  marks.supersededBy !== null ? 'superseded' : (marks.resolved?.how ?? 'unresolved')

const entryOf = (entry: NotificationSummary) => ({
  source: entry.source,
  event: entry.identity.eventId,
  sequence: entry.sequence,
  type: entry.type,
  title: entry.title,
  level: entry.level,
  why: entry.cause,
  acceptedAt: entry.acceptedAt,
  seen: entry.marks.seenAt !== null,
  state: resolutionOf(entry.marks),
  ...(entry.marks.supersededBy === null
    ? {}
    : {
        supersededBy: {
          source: entry.marks.supersededBy.source,
          event: entry.marks.supersededBy.eventId,
        },
      }),
  ...(entry.marks.snoozedUntil === null ? {} : { snoozedUntil: entry.marks.snoozedUntil }),
})

/** A subscription without its recipient: the agent only ever sees its own. */
function subscriptionOf(subscription: Subscription) {
  const { recipient: _, ...rest } = subscription
  return rest
}

const sourceOf = (source: CatalogSource) => ({
  source: source.name,
  label: source.label,
  types: source.types.map(type => ({
    type: type.name,
    label: type.label,
    description: type.description,
    kind: type.kind,
    subject: type.subject,
    agentsMaySubscribe: type.subscribable.includes('agent'),
    agentDefault: type.defaults.agent,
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
})

export type Handler<K extends NotificationsCommandName> = (
  reached: Reached,
  params: ArgumentsOf<K>['params'],
  bound: BoundNotifications,
) => Promise<Answer>
type Disposal = 'done' | 'dismiss' | 'restore'

/** The identity of a post: the source the application gave and an event id that is this agent's own. */
const postIdentity = ({ context, self }: Reached, bound: BoundNotifications, id: string) => ({
  tenant: context.tenant,
  source: bound.posts.source,
  eventId: bound.scoped(self, id),
})

const DEPTH_UNREAD = 'how deep this turn stands in a chain of notifications cannot be read now'

/** Source, emitter and causal depth come from the call. The parameters have no field for them. */
const send: Handler<'send'> = async (reached, params, bound) => {
  const { faces, context, self } = reached
  const depth = await bound.causalDepth()
  if (depth === undefined) return silent(DEPTH_UNREAD)
  const request = {
    identity: postIdentity(reached, bound, params.id),
    event: {
      type: bound.posts.types[params.type ?? 'routine'],
      subject: self.ref,
      place: await bound.place(),
      at: bound.now(),
      content: { title: params.title, body: params.body ?? '', locator: params.locator ?? null },
      replaceKey: params.replace === undefined ? null : bound.scoped(self, params.replace),
      renotify: params.renotify ?? false,
      named: [{ kind: 'person' as const }],
      origin: { emitter: self, depth },
    },
  }
  return writing(
    { command: 'send', params },
    () => faces.sending.send(context, request),
    (accepted, recalled) => ({ id: params.id, recipients: accepted.recipients, recalled }),
  )
}

const sent: Handler<'sent'> = (reached, params, bound) =>
  reading(
    { command: 'sent', params },
    () => reached.faces.sending.querySend(reached.context, postIdentity(reached, bound, params.id)),
    status =>
      status.kind === 'not-submitted'
        ? { id: params.id, accepted: false }
        : {
            id: params.id,
            accepted: true,
            recipients: status.notifications.map(({ recipient, marks }) => ({
              recipient,
              seen: marks.seenAt !== null,
              state: resolutionOf(marks),
            })),
          },
  )

const inbox: Handler<'inbox'> = ({ faces, context, self }, params) => {
  const query = {
    recipient: self,
    filter: params.filter ?? 'unresolved',
    after: params.after ?? null,
    limit: params.limit ?? 20,
  }
  return reading(
    { command: 'inbox', params },
    () => faces.inbox.list(context, query),
    page => ({ notifications: page.entries.map(entryOf), after: page.next }),
  )
}

const refOf = ({ context, self }: Reached, params: ArgumentsOf<'read'>['params']) => ({
  recipient: self,
  identity: { tenant: context.tenant, source: params.source, eventId: params.event },
})

const read: Handler<'read'> = (reached, params) =>
  reading(
    { command: 'read', params },
    () => reached.faces.inbox.read(reached.context, refOf(reached, params)),
    view => ({
      ...entryOf(view),
      subject: view.subject,
      at: view.at,
      body: view.body,
      locator: view.locator,
    }),
  )

const dispose =
  <K extends Disposal>(operation: K): Handler<K> =>
  (reached, params) =>
    writing(
      { command: operation, params },
      () => reached.faces.inbox.mark(reached.context, refOf(reached, params), operation),
      (marks, recalled) => ({ state: resolutionOf(marks), recalled }),
    )

const misfit = (message: string, params: object): Answer =>
  fail({ kind: 'invalid', problems: argumentProblems([{ path: [], message }], params) })

const ONE_OF = 'give minutes, or clear: true, one of the two'

const snooze: Handler<'snooze'> = async (reached, params, bound) => {
  const { minutes, clear, ...ref } = params
  if ((minutes === undefined) === (clear === undefined) || clear === false)
    return misfit(ONE_OF, params)
  const until =
    minutes === undefined
      ? null
      : instantSchema.parse(new Date(Date.parse(bound.now()) + minutes * 60_000).toISOString())
  return writing(
    { command: 'snooze', params },
    () => reached.faces.inbox.snooze(reached.context, refOf(reached, ref), until),
    (marks, recalled) => ({ snoozedUntil: marks.snoozedUntil, recalled }),
  )
}

const sources: Handler<'sources'> = ({ faces, context }, params) =>
  reading(
    { command: 'sources', params },
    () => faces.catalog.sources(context),
    found => ({ sources: found.map(sourceOf) }),
  )

const subscriptions: Handler<'subscriptions'> = ({ faces, context, self }, params) =>
  reading(
    { command: 'subscriptions', params },
    () => faces.subscriptions.list(context, self),
    found => ({ subscriptions: found.map(subscriptionOf) }),
  )

const changeOf = (reached: Reached, params: ArgumentsOf<'subscribe'>['params']) => ({
  recipient: reached.self,
  source: params.source,
  type: params.type,
  scope: params.scope ?? { kind: 'all' as const },
  ...(params.filter === undefined ? {} : { filter: params.filter }),
  level: params.level,
  note: params.note ?? null,
  term: params.term ?? { kind: 'standing' as const },
})

const subscribed = (subscription: Subscription, recalled: boolean) => ({
  ...subscriptionOf(subscription),
  recalled,
})

const subscribe: Handler<'subscribe'> = (reached, params) =>
  writing(
    { command: 'subscribe', params },
    () => reached.faces.subscriptions.set(reached.context, changeOf(reached, params)),
    subscribed,
  )

const unsubscribe: Handler<'unsubscribe'> = ({ faces, context, self }, params) => {
  const key = {
    recipient: self,
    source: params.source,
    type: params.type,
    scope: params.scope ?? { kind: 'all' as const },
    ...(params.filter === undefined ? {} : { filter: params.filter }),
  }
  return writing(
    { command: 'unsubscribe', params },
    () => faces.subscriptions.remove(context, key),
    (_none, recalled) => ({ recalled }),
  )
}

const shown = ({ chosen, effective, ceiling }: StrategyReading) => ({
  chosen: chosen !== null,
  kind: effective.kind,
  params: effective.params,
  revision: effective.revision,
  ...(ceiling === null ? {} : { ceiling }),
})

const MISFIT = 'set takes params and may take kind; show and default take neither'

const strategy: Handler<'strategy'> = async ({ faces, context, self }, params) => {
  const { action, kind } = params
  if (
    (action === 'set') !== (params.params !== undefined) ||
    (action !== 'set' && kind !== undefined)
  )
    return misfit(MISFIT, params)
  if (action === 'show')
    return reading(
      { command: 'strategy', params },
      () => faces.subscriptions.strategy(context, self),
      shown,
    )
  const chosen = action === 'set' ? { kind: kind ?? TIERED_KIND, params: params.params } : null
  let outcome
  try {
    outcome = await faces.subscriptions.setStrategy(context, self, chosen)
  } catch {
    return unsettled({ command: 'strategy', params })
  }
  if (outcome.kind === 'refused')
    return fail(strategyRefusalOf({ command: 'strategy', params }, outcome.reason))
  return answered({ command: 'strategy', params }, outcome, (value, recalled) => ({
    ...shown(value),
    recalled,
  }))
}

export type Reaching = Exclude<NotificationsCommandName, 'help'>
export const HANDLERS: { readonly [K in Reaching]: Handler<K> } = {
  send,
  sent,
  inbox,
  read,
  done: dispose('done'),
  dismiss: dispose('dismiss'),
  restore: dispose('restore'),
  snooze,
  sources,
  subscriptions,
  subscribe,
  unsubscribe,
  strategy,
}
