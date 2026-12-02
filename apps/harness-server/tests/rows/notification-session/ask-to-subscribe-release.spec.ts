// @module-tag slow
import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationSubscriptionsKey } from '@omne-harness/notification-cordis-contract/cordis'
import { UNIT_ORIGIN_OWNER } from '@omne-harness/notification-session'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { answerCard, pendingCard, setGate } from '../authorization/release-flow-support.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'

const NOTIFICATIONS = { kind: 'asset', category: 'tool', name: 'Notifications' } as const
const NOTE = '它写完就告诉我'
const call = (command: string, params: Record<string, unknown>) =>
  JSON.stringify({ command, params })

/** A model that subscribes strongly to the posts of a session, or posts under a name, when the last message asks. */
const script = toolCallsByRequest(body => {
  const messages = (JSON.parse(body) as { messages?: readonly { role?: string }[] }).messages ?? []
  const last = messages.at(-1)
  if (last?.role !== 'user') return []
  const said = JSON.stringify(last)
  const watched = /subscribe to ([0-9a-f]{64})/u.exec(said)?.[1]
  if (watched !== undefined)
    return [
      {
        id: 'call_subscribe',
        tool: 'Notifications',
        arguments: call('subscribe', {
          source: 'agent.posts',
          type: 'routine',
          level: 'strong',
          scope: { kind: 'subject', equals: watched },
          note: NOTE,
        }),
      },
    ]
  const named = /post now: ([a-z0-9]+)/u.exec(said)?.[1]
  return named === undefined
    ? []
    : [
        {
          id: `call_post_${named}`,
          tool: 'Notifications',
          arguments: call('send', { id: named, title: named }),
        },
      ]
})

/** The texts of the inputs notifications put into a session, oldest first. */
const wokenIn = (entries: readonly Entry[]): readonly string[] =>
  entries.flatMap(entry => {
    const payload = entry.payload as {
      source?: { owner?: unknown }
      message?: { blocks?: readonly { text?: unknown }[] }
    }
    return entry.kind === 'message.system_reminder' && payload.source?.owner === UNIT_ORIGIN_OWNER
      ? [(payload.message?.blocks ?? []).map(block => String(block.text ?? '')).join('\n')]
      : []
  })

const count = (entries: readonly Entry[], kind: string) =>
  entries.filter(entry => entry.kind === kind).length

async function settled(tree: ReleaseTree, session: string, runs: number) {
  return pollUntil(
    `${String(runs)} runs of ${session.slice(0, 8)} to end`,
    () => historyOf(tree, session),
    entries =>
      count(entries, 'run.terminal') >= runs &&
      count(entries, 'run.started') === count(entries, 'run.terminal'),
  )
}

async function say(tree: ReleaseTree, session: string, text: string) {
  const sent = await tree.cli(['send-input', '--session', session, '--text', text])
  expect(sent.status, sent.stderr).toBe(0)
}

/** The subscriptions of an agent, read as that agent: the owner may list only the person's. */
async function subscriptionsOf(tree: ReleaseTree, session: string) {
  const text = tenantCodec.encode(tree.registrar().tenant)
  if (!text.ok) throw new Error('fixture: the tenant')
  const own = { kind: 'agent', ref: session } as const
  const asAgent = {
    tenant: tenantIdSchema.parse(text.value),
    subject: null,
    actor: { kind: 'agent', recipient: own },
  } as const
  return tree.scope.get(notificationSubscriptionsKey)?.list(asAgent, own)
}

/** Every recipient's subscriptions of the tenant, as the owner reads them over notification/v2. */
async function tenantSubscriptions(tree: ReleaseTree): Promise<unknown> {
  const url = `http://127.0.0.1:${String(tree.port)}/api/notification/v2/list-tenant-subscriptions`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(tree.home)}`,
      'omne-message-id': 'm-tenant-subscriptions',
      'omne-contract-revision': '7',
    },
    body: JSON.stringify({ tenant: savedTenant(tree.home) }),
  })
  return { status: response.status, ...((await response.json()) as object) }
}

describe('notifications scene 3: the owner asks before an agent subscribes', () => {
  it(
    'the card lists the subscription; an event before the release wakes nobody, one after it brings the event and the note; the subscription records the agent and its session as its creator, and the owner sees it',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const options = {
        script,
        permission: 'auto_permission',
        extraHistoryKinds: ['message.system_reminder'],
      }
      const exitCode = await onReleaseTree(options, async tree => {
        await setGate(tree, NOTIFICATIONS, 'send', 'auto', 'scene-3-send-goes')
        await setGate(tree, NOTIFICATIONS, 'subscribe', 'ask', 'scene-3-subscribe-asks')
        const writer = await tree.startSession('you write posts when asked')
        await settled(tree, writer, 1)
        const watcher = await tree.startSession(`subscribe to ${writer}`)
        const card = await pendingCard(tree, watcher, 'the subscription')
        expect(card.question).toMatchObject({
          kind: 'release',
          target: { tool: 'Notifications', command: 'subscribe' },
          gateTitle: '订阅',
        })
        expect((card.question as { detail?: unknown }).detail).toEqual({
          state: 'given',
          rows: [
            { label: '来源', value: 'agent.posts' },
            { label: '事件类型', value: 'routine' },
            { label: '范围', value: `对象是「${writer}」` },
            { label: '强弱', value: '强提醒' },
            { label: '期限', value: '一直有效' },
            { label: '备注（agent 填的）', value: NOTE },
          ],
        })

        await say(tree, writer, 'post now: before')
        await settled(tree, writer, 2)
        expect(await subscriptionsOf(tree, watcher)).toEqual({
          kind: 'done',
          recalled: false,
          value: [],
        })
        await answerCard(tree, card, ['--option', 'allow-once'], 'scene-3-allow')
        const released = await settled(tree, watcher, 1)
        expect(count(released, 'run.started')).toBe(1)
        expect(wokenIn(released)).toEqual([])

        await say(tree, writer, 'post now: after')
        await settled(tree, writer, 3)
        const woken = wokenIn(await settled(tree, watcher, 2))
        expect(woken).toHaveLength(1)
        expect(
          [...(woken[0] ?? '').matchAll(/^(Title|Source|Event type): (.+)$/gmu)].map(m => m[0]),
        ).toEqual(['Source: agent.posts', 'Event type: routine', 'Title: after'])
        expect(woken[0]).toContain(`carry it out:\n${NOTE}`)

        expect(await subscriptionsOf(tree, watcher)).toEqual({
          kind: 'done',
          recalled: false,
          value: [
            {
              recipient: { kind: 'agent', ref: watcher },
              source: 'agent.posts',
              type: 'routine',
              scope: { kind: 'subject', equals: writer },
              level: 'strong',
              note: NOTE,
              term: { kind: 'standing' },
              creator: {
                kind: 'agent',
                actorRef: expect.stringMatching(/^principal\//u),
                originatingSessionRef: watcher,
                originatingCallRef: expect.stringMatching(/^call-/u),
              },
              expired: false,
            },
          ],
        })
        const stored = await subscriptionsOf(tree, watcher)
        const callRef =
          stored?.kind === 'done' && stored.value[0]?.creator.kind === 'agent'
            ? stored.value[0].creator.originatingCallRef
            : null
        expect(await tenantSubscriptions(tree)).toEqual({
          status: 200,
          outcome: 'succeeded',
          body: {
            subscriptions: [
              {
                recipient: { kind: 'agent', ref: watcher },
                source: 'agent.posts',
                type: 'routine',
                scope: { kind: 'subject', equals: writer },
                level: 'strong',
                note: NOTE,
                term: { kind: 'standing' },
                creator: { kind: 'agent', session: watcher, call: callRef },
                expired: false,
              },
            ],
          },
        })
      })
      expect(exitCode).toBe(0)
    },
  )
})
