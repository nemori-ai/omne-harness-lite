import type { Asker, TenantId as DrbTenantId } from '@omne-harness/drb-contract'
import type { EndpointRef, EventType, KnownAction, Millis } from '@omne-harness/mcp-contract'
import { describe, expect, it } from 'vitest'
import {
  mcpMemberLook,
  mcpMemberRefresh,
  type MemberSources,
  type Trouble,
} from '../../../src/rows/mcp/member-look.ts'
import { sourceNameOf } from '../../../src/rows/mcp-notification/sources.ts'

const TENANT =
  '{"organization":"org_abcdefghjkmnpqrstvwxyz2345","account":"acc_aaaaaaaaaaaaaaaaaaaaaaaaaa"}' as DrbTenantId
const AGENT: Asker = { tenant: TENANT, principal: 'agent-of-a-session' }
const HUMAN: Asker = { tenant: TENANT, principal: 'a-person' }
const MAIL = { name: 'mail', holding: 'held:1' } as EndpointRef
const SOURCE = sourceNameOf(MAIL)
const LISTED = '2026-12-02T09:30:00.000Z'
const text = (value: string) => ({ kind: 'string', value }) as const
const object = (entries: Readonly<Record<string, unknown>>) => ({
  kind: 'object',
  entries: Object.entries(entries).map(([key, value]) => ({ key, value })),
})
const SEND = {
  name: 'send_reply',
  lastLawful: {
    definition: object({
      description: text('Replies in a thread.'),
      inputSchema: object({
        type: text('object'),
        properties: object({ thread: object({ type: text('string') }) }),
      }),
    }),
  },
} as unknown as KnownAction
const REPLY = {
  name: 'reply.received',
  description: { untrusted: '' },
  delivery: ['push'],
  inputSchema: object({ properties: object({ thread: object({ type: text('string') }) }) }),
  payloadSchema: object({}),
} as unknown as EventType

type Setting = Readonly<{
  open?: boolean
  basisCurrent?: 'matches' | 'differs' | 'no-connection'
  connection?: Readonly<{ kind: string; reason?: string }>
  troubles?: readonly Trouble[] | null
  events?: readonly EventType[]
  refresh?: unknown
}>
function sources(set: Setting = {}): MemberSources & Readonly<{ refreshed: unknown[] }> {
  const refreshed: unknown[] = []
  const freshness = { acquiredAt: LISTED, changedNotified: false }
  const catalog = { kind: 'acquired', freshness, basisCurrent: set.basisCurrent ?? 'matches' }
  return {
    refreshed,
    held: async () => ({ ok: [MAIL] }),
    programmable: async () => set.open ?? false,
    person: async asker => asker.principal === HUMAN.principal,
    troubles: async () => (set.troubles === undefined ? [] : set.troubles),
    connection: async () => (set.connection ?? { kind: 'ready' }) as never,
    connectBound: 4000 as Millis,
    discovery: () =>
      ({
        current: async () => ({ ok: { ...catalog, actions: [SEND] } }),
        eventTypes: async () => ({
          ok: { kind: 'acquired', freshness, types: set.events ?? [REPLY] },
        }),
        async refresh(access: unknown, request: unknown) {
          refreshed.push([access, request])
          return set.refresh ?? { ok: { kind: 'published', revision: 'r2' } }
        },
      }) as never,
  }
}
const factsOf = async (asker: Asker, set: Setting = {}) => {
  const look = await mcpMemberLook(sources(set))(asker, 'mail')
  if (look.kind !== 'found') throw new Error(JSON.stringify(look))
  return look.facts
}
const down = (since: string, source: string = SOURCE, type = 'omne.source-down'): Trouble => ({
  source,
  type,
  since,
  title: `mail 的「reply.received」断了：${since}`,
})

describe('an MCP endpoint as the DRB kind asks it', () => {
  it('holds an agent to the setting «program calls» and a person not', async () => {
    expect([
      (await factsOf(AGENT)).programmable,
      (await factsOf(AGENT, { open: true })).programmable,
      (await factsOf(HUMAN)).programmable,
    ]).toEqual([false, true, true])
  })

  it('says the endpoint cannot be reached, with when its actions were listed, only while its listing stands without a connection, or the connection was lost or last failed', async () => {
    const none = 'no connection to it stands now; it connects when it is next used or refreshed'
    expect([
      (await factsOf(HUMAN)).unreachable,
      (await factsOf(HUMAN, { basisCurrent: 'differs' })).unreachable,
      (await factsOf(HUMAN, { basisCurrent: 'no-connection', connection: { kind: 'none' } }))
        .unreachable,
      (
        await factsOf(HUMAN, {
          basisCurrent: 'no-connection',
          connection: { kind: 'lost', reason: 'stream-broken' },
        })
      ).unreachable,
      (await factsOf(HUMAN, { connection: { kind: 'lost', reason: 'session-ended' } })).unreachable,
      (await factsOf(HUMAN, { connection: { kind: 'degraded', reason: 'list-failed' } }))
        .unreachable,
    ]).toEqual([
      undefined,
      undefined,
      { reason: none, listedAt: LISTED },
      { reason: 'the connection to it was lost (stream-broken)', listedAt: LISTED },
      { reason: 'the connection to it was lost (session-ended)', listedAt: LISTED },
      { reason: 'it did not answer the last time it was asked (list-failed)', listedAt: LISTED },
    ])
  })

  it('says whether its events arrive: interrupted since the earliest kind that is down, and nothing while that is not known or it has no events', async () => {
    const early = down('2026-12-02T10:00:00.000Z')
    const late = down('2026-12-02T11:00:00.000Z')
    const others = [
      down('2026-12-02T08:00:00.000Z', 'mcp.other-12345678'),
      down('2026-12-02T08:30:00.000Z', SOURCE, 'omne.gap'),
    ]
    expect([
      (await factsOf(HUMAN)).watching,
      (await factsOf(HUMAN, { troubles: others })).watching,
      (await factsOf(HUMAN, { troubles: [late, ...others, early] })).watching,
      (await factsOf(HUMAN, { troubles: null })).watching,
      (await factsOf(HUMAN, { events: [], troubles: [early] })).watching,
    ]).toEqual([
      { state: 'watching' },
      { state: 'watching' },
      { state: 'interrupted', since: early.since, reason: early.title },
      undefined,
      undefined,
    ])
    expect((await factsOf(HUMAN)).events).toEqual([
      { name: 'reply.received', type: 'reply.received', attributes: ['thread'] },
    ])
  })

  it('lists the actions again as the asker, and counts it only when the listing was taken again', async () => {
    const answers: unknown[] = []
    const kept = (kind: string) => ({ ok: { kind: 'kept', reason: { kind } } })
    for (const refresh of [
      undefined,
      kept('superseded'),
      kept('cancelled'),
      kept('listing-incomplete'),
      { failure: { kind: 'unavailable' } },
    ]) {
      const set = sources(refresh === undefined ? {} : { refresh })
      answers.push([await mcpMemberRefresh(set)(AGENT, 'mail'), set.refreshed.length])
    }
    const absent = sources()
    answers.push([await mcpMemberRefresh(absent)(AGENT, 'gone'), absent.refreshed.length])
    expect(answers).toEqual([
      [true, 1],
      [true, 1],
      [false, 1],
      [false, 1],
      [false, 1],
      [false, 0],
    ])
    const asked = sources()
    await mcpMemberRefresh(asked)(AGENT, 'mail')
    expect(asked.refreshed).toEqual([
      [
        { principal: AGENT.principal, tenant: expect.any(Object) },
        { ref: MAIL, connectBound: 4000 },
      ],
    ])
  })
})
