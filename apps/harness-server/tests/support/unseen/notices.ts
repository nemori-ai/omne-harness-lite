import {
  createChannelRegistry,
  createDelivery,
  createInbox,
  createSending,
  createSourceRegistry,
  createSubscriptions,
} from '@omne-harness/notification'
import {
  context,
  createMemoryStore,
  fakeAuthority,
  fakeCreators,
  fakeHints,
  fakeStanding,
} from '@omne-harness/notification/testing'
import {
  channelNameSchema,
  eventTypeNameSchema,
  instantSchema,
  sourceNameSchema,
} from '@omne-harness/notification-contract'
import { withReferences } from '@omne-harness/notification-local'
import { SESSION_INPUT, sessionInputChannel } from '@omne-harness/notification-session'
import { referencesOf } from '../../../src/rows/notification/session-side.ts'
import { namedWorkOf } from '../../../src/rows/session-provider/work-port.ts'
import type { Domain, MakesDomain } from './play.ts'
import { TENANT } from './sessions.ts'

const MINUTE = 60_000
const START = Date.parse('2026-11-18T06:00:00.000Z')
const instantOf = (step: number) =>
  instantSchema.parse(new Date(START + step * 10 * MINUTE).toISOString())
const SOURCE = sourceNameSchema.parse('demo.builds')
const TYPE = eventTypeNameSchema.parse('failed')
const defaults = {
  person: { channel: channelNameSchema.parse('in-app'), minLevel: 'weak' },
  agent: { channel: SESSION_INPUT, minLevel: 'weak' },
} as const
const agent = (ref: string) => ({ kind: 'agent', ref }) as const
const as = (ref: string) => context(TENANT, { kind: 'agent', recipient: agent(ref) })

/** What an agent subscribed to and what waits for it, while its work goes from session to session. */
export const noticeDomain: MakesDomain = (sessions): Domain => {
  const work = sessions.open('the work')
  const store = createMemoryStore()
  const authority = fakeAuthority()
  const clock = { now: () => instantOf(sessions.state.step) }
  const standing = fakeStanding()
  const sources = createSourceRegistry()
  sources.register({
    name: SOURCE,
    label: 'Builds',
    types: [
      {
        name: TYPE,
        label: 'Build failed',
        description: 'A build failed.',
        kind: { kind: 'event' },
        subject: { presence: 'optional', hint: 'a repository' },
        subscribable: ['person', 'agent'],
        nameable: ['person', 'agent'],
        defaults: { person: 'off', agent: 'off' },
        external: false,
      },
    ],
  })
  const channels = createChannelRegistry()
  const channel = {
    ...sessions.lines,
    send: (request: Parameters<typeof sessions.lines.send>[0]) =>
      sessions.lines.send({ ...request, principal: 'notification' }),
  }
  channels.register(sessionInputChannel({ work: channel as never, minIntervalMs: MINUTE }))
  const basis = { authority, store, sources, clock }
  const faces = withReferences(
    {
      sending: createSending({
        ...basis,
        limits: { bodyLength: 1000, causalDepth: 3 },
        defaults,
        accepted: () => {},
      }),
      inbox: createInbox({ ...basis, standing, pageLimit: 50, changed: () => {} }),
      subscriptions: createSubscriptions({
        ...basis,
        creators: fakeCreators(),
        defaults,
        beatRange: { min: 5, max: 1440 },
      }),
    },
    referencesOf(namedWorkOf(sessions.lines)),
    sources,
  )
  const delivery = createDelivery({
    ...basis,
    principal: 'notification',
    channels,
    standing,
    hints: fakeHints(),
    defaults,
    config: {
      listLimit: 3,
      retry: { maxAttempts: 50, backoffMs: [MINUTE] },
      deliverTimeoutMs: 1000,
      defaultBeatMinutes: 30,
    },
  })
  const key = (ref: string, pick: number) => ({
    recipient: agent(ref),
    source: SOURCE,
    type: TYPE,
    scope:
      pick % 2 === 0 ? { kind: 'all' as const } : { kind: 'subject' as const, equals: 'repo/a' },
  })
  const box = { filter: 'all', after: null, limit: 50 } as const
  sessions.says(work, '开始')
  sessions.takesUp(work)
  const tenant = context(TENANT).tenant

  return {
    work,
    acts: {
      subscribes: {
        by: 'agent',
        does: ({ at, pick }) =>
          faces.subscriptions.set(as(at), {
            ...key(at, pick),
            level: pick % 3 === 0 ? 'weak' : 'strong',
            note: 'look at it',
            term: { kind: 'standing' },
          }),
      },
      leaves: {
        by: 'agent',
        does: ({ at, pick }) => faces.subscriptions.remove(as(at), key(at, pick)),
      },
      subscribed: { by: 'agent', does: ({ at }) => faces.subscriptions.list(as(at), agent(at)) },
      happens: {
        by: 'other',
        does: ({ at, pick, step }) =>
          faces.sending.send(context(TENANT), {
            identity: { tenant: TENANT, source: SOURCE, eventId: `e${String(step)}` },
            event: {
              type: TYPE,
              subject: pick % 2 === 0 ? 'repo/a' : 'repo/b',
              at: instantOf(step),
              content: { title: `Build ${String(step)}`, body: 'it failed', locator: null },
              replaceKey: null,
              renotify: false,
              named: pick % 5 === 0 ? [agent(at)] : [],
              origin: null,
            },
          }),
      },
      reads: {
        by: 'agent',
        does: ({ at }) => faces.inbox.list(as(at), { recipient: agent(at), ...box }),
      },
      marks: {
        by: 'agent',
        async does({ at, pick }) {
          const page = await faces.inbox.list(as(at), { recipient: agent(at), ...box })
          if (page.kind !== 'done') return page
          const which = page.value.entries[pick % Math.max(page.value.entries.length, 1)]
          if (which === undefined) return null
          const { identity } = which
          return faces.inbox.mark(as(at), { recipient: agent(at), identity }, 'seen')
        },
      },
      rests: { by: 'agent', does: async ({ at }) => sessions.rests(at) },
      speaks: {
        by: 'agent',
        async does({ at, step }) {
          sessions.says(at, `第 ${String(step)} 句`)
          sessions.takesUp(at)
        },
      },
    },
    goesOn: () => delivery.advance(tenant),
    kept: () => null,
  }
}
