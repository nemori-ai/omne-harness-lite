import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, directoryKind, fakePorts, kindsOf } from '@omne-harness/drb/testing'
import type {
  Actor,
  Asker,
  DrbId,
  DrbServices,
  Instant,
  TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import {
  channelNameSchema,
  tenantIdSchema,
  type CallContext,
  type RecipientRef,
  type Scope,
} from '@omne-harness/notification-contract'
import {
  createInbox,
  createSending,
  createSourceRegistry,
  createSubscriptions,
} from '@omne-harness/notification'
import {
  createMemoryStore as notificationMemory,
  fakeClock,
  fakeStanding,
} from '@omne-harness/notification/testing'
import type { SessionId, SessionLineId, WorkSnapshot } from '@omne-harness/session-contract'
import { createNotificationAuthority } from '../../../src/rows/notification/authority.ts'
import { subscriptionCreators } from '../../../src/rows/notification/creators.ts'
import { drainOutbox, type OutboxReads } from '../../../src/rows/drb-notification/outbox.ts'
import { drbAdmission, drbSource } from '../../../src/rows/drb-notification/source.ts'
import { drbSubscriptions } from '../../../src/rows/drb-notification/subscriptions.ts'
import type { CallOrigin } from '../../../src/rows/tool-bindings/live-calls.ts'

export const TENANT = 'org:acme/acct:ana' as DrbTenantId
export const NOTIFIED = tenantIdSchema.parse(TENANT)
export const PERSON: Actor = { kind: 'person', principal: 'ana' }
export const agent = (session: string): RecipientRef => ({ kind: 'agent', ref: session })
const asAgent = (session: string): CallContext => ({
  tenant: NOTIFIED,
  subject: null,
  actor: { kind: 'agent', recipient: { kind: 'agent', ref: session } },
})

/** DRB and Notification in memory, joined by the row's adapters: the source, the subscriptions port and the outbox. */
export function world() {
  const authority = createNotificationAuthority({ sessionOfTenant: async () => true })
  const sources = createSourceRegistry()
  const store = notificationMemory()
  const clock = fakeClock('2026-12-01T09:00:00.000Z')
  const defaults = {
    person: { channel: channelNameSchema.parse('in-app'), minLevel: 'weak' },
    agent: { channel: channelNameSchema.parse('session'), minLevel: 'weak' },
  } as const
  const sending = createSending({
    authority,
    store,
    sources,
    clock,
    limits: { bodyLength: 1000, causalDepth: 3 },
    defaults,
    accepted: () => {},
  })
  const CALL = 'call-of-'
  const calls = new Map<unknown, string>()
  /** `calls` false: every tool call has ended, so a creator is known only while the port lends one. */
  const live = { sending: true, calls: true }
  const lent = new Map<string, CallOrigin>()
  /** The first session of the line a session is on; a session not here is the first of its own. */
  const lines = new Map<string, string>()
  /** The session that goes on with a line, null while it is not created; a line not here is in one session. */
  const heads = new Map<string, string | null>()
  const originOfCall = (call: string | undefined): CallOrigin | undefined =>
    call?.startsWith(CALL)
      ? { actorRef: `agent-of-${call.slice(CALL.length)}`, session: call.slice(CALL.length), call }
      : undefined
  const subscriptions = createSubscriptions({
    authority,
    store,
    sources,
    creators: subscriptionCreators(
      (_tenant, call) => (live.calls ? originOfCall(call) : undefined) ?? lent.get(call),
    ),
    clock,
    defaults,
    beatRange: { min: 5, max: 1440 },
  })
  const inbox = createInbox({
    authority,
    store,
    standing: fakeStanding(),
    sources,
    clock,
    pageLimit: 50,
  })
  const sendingNow = () => (live.sending ? sending : undefined)
  const drbPorts = fakePorts()
  let minted = 0
  let services: DrbServices
  const port = drbSubscriptions({
    subscriptions: () => subscriptions,
    consumers: () => drbPorts.ports().consumers,
    originOf: asker => originOfCall(calls.get(asker.principal)),
    work: {
      lineOf: async (_tenant, session) =>
        session === 'unread'
          ? { kind: 'unavailable' }
          : { kind: 'line', line: (lines.get(session) ?? session) as SessionLineId },
      async standing(_tenant, session) {
        if (session === 'unread') return { kind: 'unavailable' }
        const line = (lines.get(session) ?? session) as SessionLineId
        const goesOn = heads.get(line)
        const from = session as SessionId
        const segments = [from]
        if (goesOn === null) return { kind: 'on-the-way', line, segments, from, next: from }
        const of = { line, segments, session: (goesOn ?? session) as SessionId }
        return { kind: 'work', ...of, stands: 'quiet', work: {} as WorkSnapshot }
      },
    },
    async lend(_tenant, origin, run) {
      lent.set(origin.call, origin)
      try {
        return await run()
      } finally {
        lent.delete(origin.call)
      }
    },
  })
  services = createDrbServices({
    store: createMemoryStore(),
    kinds: kindsOf({ workspace: directoryKind() }),
    ports: () => ({ ...drbPorts.ports(), subscriptions: port }),
    clock: { now: () => '2026-12-01T09:00:00.000Z' as Instant },
    mint: () => `drb_${String((minted += 1)).padStart(8, '0')}` as DrbId,
    kindTimeoutMs: 500,
  })
  const register = () => sources.register(drbSource(drbAdmission(() => services)))
  let withdraw = register()
  const reads: OutboxReads = {
    services: () => services,
    sending: sendingNow,
  }
  /** The asker of a session's tool call: its principal names the call that is open. */
  const askerOf = (session: string): Asker => {
    const principal = { session }
    calls.set(principal, `${CALL}${session}`)
    return { tenant: TENANT, principal }
  }
  const by = (session: string): Actor => ({ kind: 'agent', principal: session, consumer: session })
  async function make(title: string, members: readonly (readonly [string, string])[]) {
    const made = await services.manage.create({ tenant: TENANT, principal: 'ana' }, PERSON, {
      title,
      purpose: '',
      scope: '',
      members: members.map(([name, path]) => ({
        ref: { kind: 'workspace', identity: path },
        role: { name, purpose: '' },
      })),
      request: `make-${title}`,
    })
    if (made.kind !== 'done') throw new Error(JSON.stringify(made))
    return made.value.drb.id
  }
  const boxOf = async (recipient: RecipientRef) => {
    const ctx =
      recipient.kind === 'person'
        ? { ...asAgent(''), actor: { kind: 'owner' } as const }
        : asAgent(recipient.ref)
    const page = await inbox.list(ctx, { recipient, filter: 'all', after: null, limit: 50 })
    if (page.kind !== 'done') throw new Error(`inbox answered ${page.kind}`)
    return page.value.entries.map(entry => [entry.identity.eventId, entry.type, entry.title])
  }
  const subscribed = async (session: string) => {
    const listed = await subscriptions.list(asAgent(session), agent(session))
    if (listed.kind !== 'done') throw new Error(`list answered ${listed.kind}`)
    return listed.value.map(each => [each.type, each.scope, each.level, each.creator])
  }
  /** The entries of an inbox from DRB, oldest first, as Notification keeps them. */
  const inboxOf = async (recipient: RecipientRef) => {
    const ctx =
      recipient.kind === 'person'
        ? { ...asAgent(''), actor: { kind: 'owner' } as const }
        : asAgent(recipient.ref)
    const page = await inbox.list(ctx, { recipient, filter: 'all', after: null, limit: 50 })
    if (page.kind !== 'done') throw new Error(`inbox answered ${page.kind}`)
    return page.value.entries
  }
  /** A session subscribes itself with Notification, not through DRB: what stood before DRB recorded intents. */
  const subscribeDirectly = async (session: string, types: readonly string[], scope: Scope) => {
    const answers: string[] = []
    for (const type of types) {
      const change = {
        recipient: agent(session),
        source: 'drb.drbs',
        type,
        scope,
        level: 'weak',
        note: null,
        term: { kind: 'standing' },
      } as const
      const ctx = { ...asAgent(session), call: `${CALL}${session}` }
      answers.push((await subscriptions.set(ctx, change as never)).kind)
    }
    return answers
  }
  const pending = async () => {
    const read = await services.outbox.pending(TENANT)
    return read.kind === 'read' ? read.value.map(item => item.id) : read
  }
  return {
    services: () => services,
    drbPorts,
    port,
    lines,
    heads,
    live,
    sources,
    /** Takes the source off the registry while it runs: Notification closes no scope of it then. */
    withoutSource: async (run: () => Promise<void>) => {
      withdraw()
      await run()
      withdraw = register()
    },
    make,
    askerOf,
    by,
    boxOf,
    inboxOf,
    subscribeDirectly,
    subscribed,
    pending,
    drain: () => drainOutbox(reads, TENANT),
  }
}

export const follow = (consumer: string, drb: DrbId, member: string | null = null) =>
  ({ recipient: { kind: 'session', consumer }, drb, member }) as const
