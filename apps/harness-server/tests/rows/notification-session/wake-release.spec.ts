// @module-tag slow
import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { UNIT_ORIGIN_OWNER, unitOfRecord } from '@omne-harness/notification-session'
import { runtimeContextTenantScopeKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { tenantScopeIssuerOf } from '../../../src/entry/principals.ts'
import { createStandingItemsReader } from '../../../src/rows/notification/standing.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const call = (command: string, params: Record<string, unknown>) =>
  JSON.stringify({ command, params })

/**
 * A model that does what the last message asks: subscribes strongly to the posts of a session, posts under a name,
 * and relays a notification that brought the note `relay it`; it has nothing to add to a tool result.
 */
const script = toolCallsByRequest(body => {
  const messages = (JSON.parse(body) as { messages?: readonly { role?: string }[] }).messages ?? []
  const last = messages.at(-1)
  const said = JSON.stringify(last ?? '')
  if (last?.role === 'tool') return []
  const subscribed = /subscribe to ([0-9a-f]{64})/u.exec(said)?.[1]
  if (subscribed !== undefined)
    return [
      {
        id: `call_subscribe_${subscribed.slice(0, 8)}`,
        tool: 'Notifications',
        arguments: call('subscribe', {
          source: 'agent.posts',
          type: 'post',
          level: 'strong',
          scope: { kind: 'subject', equals: subscribed },
          note: 'relay it',
        }),
      },
    ]
  const named = /post now: ([a-z0-9]+)/u.exec(said)?.[1]
  if (named !== undefined)
    return [
      {
        id: `call_post_${named}`,
        tool: 'Notifications',
        arguments: call('send', { id: named, title: named }),
      },
    ]
  if (said.includes('A notification reached this session') && said.includes('relay it')) {
    const turn = body.split('A notification reached this session').length - 1
    return [
      {
        id: `call_relay_${String(turn)}`,
        tool: 'Notifications',
        arguments: call('send', { id: `relay-${String(turn)}`, title: 'relay' }),
      },
    ]
  }
  return []
})

type Woken = Readonly<{ unit: string; depth: number; text: string }>

/** The inputs notifications put into a session, oldest first. */
function wokenIn(entries: readonly Entry[]): readonly Woken[] {
  return entries.flatMap(entry => {
    const payload = entry.payload as {
      source?: { owner?: unknown; record?: unknown }
      message?: { blocks?: readonly { text?: unknown }[] }
    }
    if (entry.kind !== 'message.system_reminder' || payload.source?.owner !== UNIT_ORIGIN_OWNER)
      return []
    const origin = unitOfRecord(payload.source.record)
    const text = (payload.message?.blocks ?? []).map(block => String(block.text ?? '')).join('\n')
    return origin === null ? [] : [{ ...origin, text }]
  })
}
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

function standingOf(tree: ReleaseTree) {
  const { tenant } = tree.registrar()
  const principal = tenantScopeIssuerOf(tree.env)(tenant)
  const text = tenantCodec.encode(tenant)
  if (principal === undefined || !text.ok) throw new Error('fixture: the tenant-level scope')
  const reader = createStandingItemsReader<unknown>({
    scope: () => tree.scope.get(runtimeContextTenantScopeKey),
    principal: async () => principal,
  })
  return async () => {
    const read = await reader.read(tenantIdSchema.parse(text.value))
    return read.kind === 'ok'
      ? read.items.filter(item => item.source === 'notification.system')
      : read.kind
  }
}

describe('notifications reach the session of an entrusted agent on the release tree', () => {
  it(
    'a strong notification is one input that wakes the session; a post from that turn stands one deeper; an archived session takes none and its destination is blocked',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const options = {
        script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const writer = await tree.startSession('you write posts when asked')
        await settled(tree, writer, 1)
        const relay = await tree.startSession(`subscribe to ${writer}`)
        await settled(tree, relay, 1)
        const last = await tree.startSession(`subscribe to ${relay}`)
        await settled(tree, last, 1)
        expect(wokenIn(await historyOf(tree, relay))).toEqual([])

        await say(tree, writer, 'post now: p1')
        const woken = wokenIn(await settled(tree, relay, 2))
        expect(woken.map(({ depth }) => depth)).toEqual([1])
        expect(woken[0]?.text).toContain('Source: agent.posts\nEvent type: post')
        expect(woken[0]?.text).toContain(`Emitted by: the agent of session ${writer}`)
        expect(woken[0]?.text).toContain('The note you left on that subscription:\nrelay it')
        expect(woken[0]?.text).toContain('Title: p1')
        const deeper = wokenIn(await settled(tree, last, 2))
        expect(deeper.map(({ depth }) => depth)).toEqual([2])
        expect(deeper[0]?.text).toContain(`Emitted by: the agent of session ${relay}`)
        expect(deeper[0]?.text).toContain('Title: relay')
        // The writer took no input of its own post, and the turn a person began stands at no depth.
        expect(wokenIn(await historyOf(tree, writer))).toEqual([])

        const standing = standingOf(tree)
        expect(await standing()).toEqual([])
        expect('ok' in (await tree.archive(last))).toBe(true)
        await say(tree, writer, 'post now: p2')
        expect(wokenIn(await settled(tree, relay, 3)).map(({ depth }) => depth)).toEqual([1, 1])
        const blocked = await pollUntil(
          'the destination of the archived session to be blocked',
          standing,
          items => Array.isArray(items) && items.length > 0,
        )
        expect(blocked).toEqual([
          expect.objectContaining({
            type: 'delivery-blocked',
            title: '通知推不到「session-input」',
          }),
        ])
        expect(wokenIn(await historyOf(tree, last)).map(({ depth }) => depth)).toEqual([2])
      })
      expect(exitCode).toBe(0)
    },
  )
})
