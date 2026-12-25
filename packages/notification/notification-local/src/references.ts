import {
  findEventType,
  parseSendRequest,
  parseWith,
  scopePruneSchema,
  subscriptionChangeSchema,
  subscriptionKeySchema,
  type CallContext,
  type EventFacts,
  type Locator,
  type NotificationInbox,
  type NotificationSending,
  type NotificationSubscriptions,
  type NotificationSummary,
  type Outcome,
  type RecipientRef,
  type Scope,
  type Subscription,
  type TenantId,
} from '@omne-harness/notification-contract'
import type { NotificationSources } from '@omne-harness/notification'

/** An agent whose work was handed on goes by several references; everything of it is kept under one. */
export type References = Readonly<{
  /** The one it is kept under. Undefined: it cannot be read now. */
  kept(tenant: TenantId, agent: string): Promise<string | undefined>
  /** The one that goes on with the work now. */
  current(tenant: TenantId, agent: string): Promise<string>
  /** A locator as it leads now. */
  leads(tenant: TenantId, locator: Locator): Promise<Locator>
}>

type Faces = Readonly<{
  sending: NotificationSending
  inbox: NotificationInbox
  subscriptions: NotificationSubscriptions
}>
type Name = (agent: string) => Promise<string>

class Unread extends Error {}
const UNAVAILABLE = { kind: 'basis-unavailable' } as const

function once(read: Name): Name {
  const asked = new Map<string, Promise<string>>()
  return agent => {
    const answer = asked.get(agent) ?? read(agent)
    asked.set(agent, answer)
    return answer
  }
}

async function recipientBy<R extends RecipientRef>(name: Name, recipient: R): Promise<R> {
  return recipient.kind === 'agent' ? { ...recipient, ref: await name(recipient.ref) } : recipient
}

const scopeBy = async (name: Name, scope: Scope): Promise<Scope> =>
  scope.kind === 'subject' ? { ...scope, equals: await name(scope.equals) } : scope

async function actingBy(name: Name, ctx: CallContext): Promise<CallContext> {
  const { actor } = ctx
  if (actor.kind !== 'agent') return ctx
  return { ...ctx, actor: { ...actor, recipient: await recipientBy(name, actor.recipient) } }
}

async function valueBy<T, R>(
  outcome: Outcome<T, R>,
  shown: (value: T) => Promise<T>,
): Promise<Outcome<T, R>> {
  return outcome.kind === 'done' ? { ...outcome, value: await shown(outcome.value) } : outcome
}

/** How the agents a face is given are named to what is kept, and how what is kept is shown. */
function namingBy(references: References, sources: Pick<NotificationSources, 'lookup'>) {
  function aboutAgent(tenant: TenantId, { source, type }: Pick<Subscription, 'source' | 'type'>) {
    const found = sources.lookup(source, tenant)
    return (
      found.kind === 'registered' && findEventType(found.declaration, type)?.subject.agent === true
    )
  }

  const keptIn = (tenant: TenantId): Name =>
    once(async agent => {
      const kept = await references.kept(tenant, agent).catch(() => undefined)
      if (kept === undefined) throw new Unread()
      return kept
    })
  const currentIn = (tenant: TenantId): Name =>
    once(agent => references.current(tenant, agent).catch(() => agent))

  async function asKept<T>(
    ctx: CallContext,
    run: (name: Name, own: CallContext) => Promise<T>,
  ): Promise<T | typeof UNAVAILABLE> {
    const name = keptIn(ctx.tenant)
    try {
      return await run(name, await actingBy(name, ctx))
    } catch (error) {
      if (error instanceof Unread) return UNAVAILABLE
      throw error
    }
  }

  const towards =
    <A extends readonly unknown[], T>(
      method: (ctx: CallContext, recipient: RecipientRef, ...rest: A) => Promise<T>,
    ) =>
    (ctx: CallContext, recipient: RecipientRef, ...rest: A) =>
      asKept(ctx, async (name, own) => method(own, await recipientBy(name, recipient), ...rest))

  const about =
    <Q extends Readonly<{ recipient: RecipientRef }>, A extends readonly unknown[], T>(
      method: (ctx: CallContext, query: Q, ...rest: A) => Promise<T>,
    ) =>
    (ctx: CallContext, query: Q, ...rest: A) =>
      asKept(ctx, async (name, own) => {
        const recipient = await recipientBy(name, query.recipient)
        return method(own, { ...query, recipient }, ...rest)
      })

  async function eventBy(name: Name, event: EventFacts, ofAgent: boolean): Promise<EventFacts> {
    const { named, origin, subject, alsoAbout } = event
    return {
      ...event,
      named: await Promise.all(named.map(each => recipientBy(name, each))),
      origin: origin && { ...origin, emitter: await recipientBy(name, origin.emitter) },
      ...(ofAgent && {
        subject: subject && (await name(subject)),
        ...(alsoAbout && { alsoAbout: await Promise.all(alsoAbout.map(name)) }),
      }),
    }
  }

  async function keyBy<K extends Pick<Subscription, 'recipient' | 'source' | 'type' | 'scope'>>(
    name: Name,
    tenant: TenantId,
    key: K,
  ): Promise<K> {
    const { scope } = key
    return {
      ...key,
      recipient: await recipientBy(name, key.recipient),
      scope: aboutAgent(tenant, key) ? await scopeBy(name, scope) : scope,
    }
  }

  async function summaryBy<S extends NotificationSummary>(
    name: Name,
    tenant: TenantId,
    summary: S,
  ): Promise<S> {
    const recipient = await recipientBy(name, summary.recipient)
    if (!aboutAgent(tenant, summary)) return { ...summary, recipient }
    const { subject, cause } = summary
    return {
      ...summary,
      recipient,
      subject: subject && (await name(subject)),
      cause:
        cause.kind === 'subscription'
          ? { ...cause, scope: await scopeBy(name, cause.scope) }
          : cause,
    }
  }

  const pointed = async <P extends Readonly<{ locator: Locator | null }>>(
    tenant: TenantId,
    pointing: P,
  ): Promise<P> => ({
    ...pointing,
    locator: pointing.locator && (await references.leads(tenant, pointing.locator)),
  })
  const listed = (ctx: CallContext) => {
    const name = currentIn(ctx.tenant)
    return (found: readonly Subscription[]) =>
      Promise.all(found.map(each => keyBy(name, ctx.tenant, each)))
  }

  return {
    aboutAgent,
    currentIn,
    asKept,
    towards,
    about,
    eventBy,
    keyBy,
    summaryBy,
    pointed,
    listed,
  }
}

/** The faces as their callers have them: an agent is taken by any of its references, kept under one, and shown by the one that goes on now. */
export function withReferences<F extends Faces>(
  faces: F,
  references: References,
  sources: Pick<NotificationSources, 'lookup'>,
): F {
  const { aboutAgent, currentIn, asKept, towards, about, ...by } = namingBy(references, sources)
  const { eventBy, keyBy, summaryBy, pointed, listed } = by
  const { sending, inbox, subscriptions } = faces

  return {
    ...faces,
    sending: {
      ...sending,
      async send(ctx, input) {
        const parsed = parseSendRequest(input)
        if ('refused' in parsed) return sending.send(ctx, input)
        const { identity, event } = parsed.ok
        const ofAgent = aboutAgent(ctx.tenant, { source: identity.source, type: event.type })
        return asKept(ctx, async (name, own) =>
          sending.send(own, { identity, event: await eventBy(name, event, ofAgent) }),
        )
      },
      async prune(ctx, input) {
        const parsed = parseWith(scopePruneSchema, input)
        return 'refused' in parsed
          ? sending.prune(ctx, input)
          : about(sending.prune)(ctx, parsed.ok)
      },
    },
    inbox: {
      async list(ctx, query) {
        const name = currentIn(ctx.tenant)
        return valueBy(await about(inbox.list)(ctx, query), async page => ({
          ...page,
          entries: await Promise.all(page.entries.map(each => summaryBy(name, ctx.tenant, each))),
        }))
      },
      standing: async (ctx, recipient) =>
        valueBy(await towards(inbox.standing)(ctx, recipient), items =>
          Promise.all(items.map(item => pointed(ctx.tenant, item))),
        ),
      read: async (ctx, ref) =>
        valueBy(await about(inbox.read)(ctx, ref), async view =>
          pointed(ctx.tenant, await summaryBy(currentIn(ctx.tenant), ctx.tenant, view)),
        ),
      mark: about(inbox.mark),
      snooze: about(inbox.snooze),
    },
    subscriptions: {
      async set(ctx, input) {
        const parsed = parseWith(subscriptionChangeSchema, input)
        if ('refused' in parsed) return subscriptions.set(ctx, input)
        const answer = await asKept(ctx, async (name, own) =>
          subscriptions.set(own, await keyBy(name, ctx.tenant, parsed.ok)),
        )
        return valueBy(answer, set => keyBy(currentIn(ctx.tenant), ctx.tenant, set))
      },
      async remove(ctx, input) {
        const parsed = parseWith(subscriptionKeySchema, input)
        if ('refused' in parsed) return subscriptions.remove(ctx, input)
        return asKept(ctx, async (name, own) =>
          subscriptions.remove(own, await keyBy(name, ctx.tenant, parsed.ok)),
        )
      },
      list: async (ctx, recipient) =>
        valueBy(await towards(subscriptions.list)(ctx, recipient), listed(ctx)),
      listTenant: async ctx => valueBy(await subscriptions.listTenant(ctx), listed(ctx)),
      beat: towards(subscriptions.beat),
      setBeat: towards(subscriptions.setBeat),
      strategy: towards(subscriptions.strategy),
      setStrategy: towards(subscriptions.setStrategy),
      setFocus: towards(subscriptions.setFocus),
      setCeiling: towards(subscriptions.setCeiling),
    },
  }
}
