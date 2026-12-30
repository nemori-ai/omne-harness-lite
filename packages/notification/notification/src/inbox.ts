import {
  parseWith,
  recipientRefSchema,
  sendIdentitySchema,
  type CallContext,
  type InboxQuery,
  type InboxRefusal,
  type NotificationInbox,
  type NotificationRef,
  type NotificationRefInput,
  type RecipientRef,
  instantSchema,
  type TenantId,
} from '@omne-harness/notification-contract'
import {
  ask,
  type AuthorityAction,
  type Clock,
  type NotificationAuthority,
  type StandingItems,
} from './ports.ts'
import { standingFor } from './standing-for.ts'
import type { NotificationSources } from './registries.ts'
import type { NotificationStore, StoreAnswer } from './store.ts'
import { notWritten, UNAVAILABLE } from './not-written.ts'
import type { SnoozeResult } from './transactions/mark.ts'

export type InboxDependencies = Readonly<{
  authority: NotificationAuthority
  store: NotificationStore
  standing: StandingItems
  sources: NotificationSources
  clock: Clock
  pageLimit: number
  /** Told after a commit that changes when a tenant's notifications are remindable. */
  changed?: (tenant: TenantId) => void
}>

const refuse = <R extends InboxRefusal>(reason: R) => ({ kind: 'refused', reason }) as const
type Blocked = typeof UNAVAILABLE | ReturnType<typeof refuse<'not-found'>>

function parseRef(ref: NotificationRefInput): NotificationRef | null {
  const recipient = parseWith(recipientRefSchema, ref.recipient)
  const identity = parseWith(sendIdentitySchema, ref.identity)
  return 'ok' in recipient && 'ok' in identity
    ? { recipient: recipient.ok, identity: identity.ok }
    : null
}

function parseQuery(query: InboxQuery, pageLimit: number): InboxQuery | null {
  const recipient = parseWith(recipientRefSchema, query.recipient)
  if (!('ok' in recipient)) return null
  if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > pageLimit) return null
  if (query.after !== null && (!Number.isInteger(query.after) || query.after < 0)) return null
  if (query.filter !== 'unresolved' && query.filter !== 'all') return null
  return { ...query, recipient: recipient.ok }
}

export function createInbox(deps: InboxDependencies): NotificationInbox {
  /** No authority answers the same as a notification that does not exist. */
  async function gate(
    ctx: CallContext,
    kind: Extract<AuthorityAction['kind'], 'read-inbox' | 'dispose'>,
    recipient: RecipientRef,
  ): Promise<Blocked | null> {
    const answer = await ask(deps.authority, ctx, { kind, recipient })
    if (answer === 'denied') return refuse('not-found')
    return answer === 'unavailable' ? UNAVAILABLE : null
  }

  /** Null: the caller may dispose this notification of this tenant. */
  async function disposable(ctx: CallContext, ref: NotificationRef) {
    const blocked = await gate(ctx, 'dispose', ref.recipient)
    if (blocked !== null) return blocked
    return ref.identity.tenant === ctx.tenant ? null : refuse('not-found')
  }

  function disposed(answer: StoreAnswer<SnoozeResult>, applied: () => void) {
    if (answer.kind === 'rolled-back') return notWritten(answer)
    if (answer.kind === 'unknown') return { kind: 'unknown' } as const
    const result = answer.value
    if (result.kind === 'not-found') return refuse('not-found')
    if (result.kind === 'refused') return refuse(result.reason)
    if (result.kind === 'applied') applied()
    return { kind: 'done', recalled: result.kind === 'recalled', value: result.marks } as const
  }

  return {
    async list(ctx, input) {
      const query = parseQuery(input, deps.pageLimit)
      if (query === null) return refuse('invalid-request')
      const blocked = await gate(ctx, 'read-inbox', query.recipient)
      if (blocked !== null) return blocked
      const page = await deps.store.box(ctx.tenant, query)
      if (page.kind === 'unavailable') return UNAVAILABLE
      return { kind: 'done', recalled: false, value: page.value }
    },

    async standing(ctx, input) {
      const recipient = parseWith(recipientRefSchema, input)
      if (!('ok' in recipient)) return refuse('invalid-request')
      const blocked = await gate(ctx, 'read-inbox', recipient.ok)
      if (blocked !== null) return blocked
      const addressed = await standingFor(deps, ctx.tenant, [recipient.ok], deps.clock.now())
      if (addressed === null) return UNAVAILABLE
      const value = addressed.flatMap(({ item, selected }) =>
        selected.map(({ level }) => ({ ...item, level })),
      )
      return { kind: 'done', recalled: false, value }
    },

    async read(ctx, input) {
      const ref = parseRef(input)
      if (ref === null) return refuse('invalid-request')
      const blocked = await gate(ctx, 'read-inbox', ref.recipient)
      if (blocked !== null) return blocked
      if (ref.identity.tenant !== ctx.tenant) return refuse('not-found')
      const view = await deps.store.notification(ctx.tenant, ref)
      if (view.kind === 'unavailable') return UNAVAILABLE
      if (view.value === null) return refuse('not-found')
      return { kind: 'done', recalled: false, value: view.value }
    },

    async mark(ctx, input, operation) {
      const ref = parseRef(input)
      if (ref === null || !['seen', 'done', 'dismiss', 'restore'].includes(operation))
        return refuse('invalid-request')
      const stop = await disposable(ctx, ref)
      if (stop !== null) return stop
      const command = { ref, operation, now: deps.clock.now() }
      return disposed(await deps.store.mark(ctx.tenant, command), () => {})
    },

    async snooze(ctx, input, until) {
      const ref = parseRef(input)
      const time = until === null ? null : instantSchema.safeParse(until)
      if (ref === null || time?.success === false) return refuse('invalid-request')
      const stop = await disposable(ctx, ref)
      if (stop !== null) return stop
      const command = { ref, until: time?.data ?? null, now: deps.clock.now() }
      return disposed(await deps.store.snooze(ctx.tenant, command), () =>
        deps.changed?.(ctx.tenant),
      )
    },
  }
}
