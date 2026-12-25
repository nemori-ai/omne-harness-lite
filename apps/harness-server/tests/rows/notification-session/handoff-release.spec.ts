// @module-tag slow
import { expect, it } from 'vitest'
import { tenantIdSchema, type CallContext } from '@omne-harness/notification-contract'
import {
  notificationInboxKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { FILED, misfiled } from '../../support/session-columns.ts'

const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADDING = 'memo '.repeat(8_000)
const POSTS = 'agent.posts'
const PERSON = { kind: 'person' } as const
type Command = Readonly<{ command: string; params: object }>
type Step = Readonly<{ text: string; tool?: string; call?: Command }>

const daily = (id: string): Command => ({
  command: 'send',
  params: { id, title: `Report ${id}`, replace: 'daily' },
})
const follow = (session: string): Command => ({
  command: 'subscribe',
  params: {
    source: POSTS,
    type: 'routine',
    level: 'strong',
    scope: { kind: 'subject', equals: session },
  },
})

/** What the watcher does before and after its handoff; the writer posts what it is told to. */
function stepOf(asked: Asked, before: Asked[], after: Asked[]): Step {
  const post = /post now: ([a-z0-9]+)/u.exec(asked.last?.text ?? '')?.[1]
  if (asked.last?.from !== 'tool' && post !== undefined)
    return { text: 'Posting.', call: { command: 'send', params: { id: post, title: post } } }
  if (asked.mentions(BATON)) {
    after.push(asked)
    if (after.length === 1) return { text: 'Reporting.', call: daily('r2') }
    if (after.length === 2)
      return { text: 'What do I follow?', call: { command: 'subscriptions', params: {} } }
    return { text: 'done' }
  }
  const writer = /watch ([0-9a-f]{64})/u.exec(asked.transcript)?.[1]
  if (writer === undefined || after.length > 0) return { text: 'done' }
  before.push(asked)
  if (before.length === 1) return { text: 'Following.', call: follow(writer) }
  if (before.length === 2) return { text: 'Reporting.', call: daily('r1') }
  if (before.length > 90) throw new Error('the long conversation did not hand off')
  const unknown = { command: 'unknown-command', params: {} }
  return { text: `STEP ${String(before.length)}: ${PADDING}`, tool: 'Ask', call: unknown }
}

function script(before: Asked[], after: Asked[]): GatewayScript {
  let calls = 0
  return ({ asked }) => {
    const { text, tool = 'Notifications', call } = stepOf(asked, before, after)
    const serving = { model: asked.model, provider: 'Moonshot AI' }
    const asking = call && {
      index: 0,
      id: `call_${String((calls += 1))}`,
      type: 'function',
      function: { name: tool, arguments: JSON.stringify(call) },
    }
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        { ...serving, choices: [{ delta: { content: text } }] },
        ...(asking ? [{ ...serving, choices: [{ delta: { tool_calls: [asking] } }] }] : []),
        { choices: [{ delta: {}, finish_reason: asking ? 'tool_calls' : 'stop' }] },
      ]),
    }
  }
}

const count = (entries: readonly Entry[], kind: string): number =>
  entries.filter(entry => entry.kind === kind).length
const ended = (entries: readonly Entry[], runs: number): boolean =>
  count(entries, 'run.started') >= runs &&
  count(entries, 'run.started') === count(entries, 'run.terminal')
const heard = (entries: readonly Entry[], title: string): number =>
  entries.filter(
    entry =>
      entry.kind === 'message.system_reminder' &&
      JSON.stringify(entry.payload).includes(`Title: ${title}`),
  ).length

const ownerOf = (tree: ReleaseTree): CallContext => ({
  tenant: tenantIdSchema.parse(savedTenant(tree.home)),
  subject: null,
  actor: { kind: 'owner' },
})

/** The reports in the inbox of the person, oldest first. */
async function reports(tree: ReleaseTree) {
  const query = { recipient: PERSON, filter: 'all', after: null, limit: 50 } as const
  const page = await tree.scope.get(notificationInboxKey)?.list(ownerOf(tree), query)
  if (page?.kind !== 'done') throw new Error('the inbox did not answer')
  return page.value.entries.filter(({ title }) => title.startsWith('Report'))
}

it(
  'after a handoff the successor has the subscriptions and the posts of its line; an event reaches it once and the origin not at all; the person who followed the origin hears of its posts and is led to the successor',
  { timeout: 480_000 },
  async () => {
    const before: Asked[] = []
    const after: Asked[] = []
    const options = {
      script: script(before, after),
      permission: 'bypass-permissions',
      model: 'moonshotai/kimi-k2.7-code',
      compactionTriggerPercent: '20',
      unacknowledgedResults: 8,
      extraHistoryKinds: ['message.system_reminder', 'session.handed-off'],
    }
    await onReleaseTree(options, async tree => {
      const settled = (session: string, runs: number) =>
        pollUntil(
          `${String(runs)} runs of ${session.slice(0, 8)} to end`,
          () => historyOf(tree, session),
          entries => ended(entries, runs),
        )
      const writer = await tree.startSession('you post when you are asked')
      await settled(writer, 1)
      const origin = await tree.startSession(`watch ${writer}. ${PADDING}`)
      const subscriptions = tree.scope.get(notificationSubscriptionsKey)!
      const followed = {
        recipient: PERSON,
        source: POSTS,
        type: 'routine',
        scope: { kind: 'subject', equals: origin },
        level: 'strong',
        note: null,
        term: { kind: 'standing' },
      } as const
      expect(await subscriptions.set(ownerOf(tree), followed)).toMatchObject({ kind: 'done' })

      const listed = async () => {
        const tenant = tenantOf(savedTenant(tree.home))
        const answer = await tree.clients.session['list-sessions']({ tenant, cursor: null })
        const found = answer.outcome === 'succeeded' ? answer.body.sessions : []
        return found as readonly Readonly<{ session: string; origin?: string | null }>[]
      }
      const successor = await pollUntil(
        'the session to hand off',
        async () => (await listed()).find(item => item.origin === origin)?.session ?? '',
        found => found !== '',
      )
      await settled(origin, 1)
      await settled(successor, 1)
      expect(after[2]?.last?.text).toContain(writer)

      const [first, second] = await reports(tree)
      // A routine post is weak for a person: this one is strong because the person follows the line.
      expect(second).toMatchObject({ title: 'Report r2', level: 'strong', subject: successor })
      expect(first).toMatchObject({
        title: 'Report r1',
        marks: { supersededBy: second?.identity },
      })

      const told = await tree.cli(['send-input', '--session', writer, '--text', 'post now: p1'])
      expect(told.status, told.stderr).toBe(0)
      const woken = await settled(successor, 2)
      expect(heard(woken, 'p1')).toBe(1)
      const old = await historyOf(tree, origin)
      expect([heard(old, 'p1'), count(old, 'run.started')]).toEqual([0, 1])
      expect(await subscriptions.list(ownerOf(tree), PERSON)).toMatchObject({
        value: [{ scope: { equals: successor } }],
      })
      expect(misfiled(tree.storageRoot, { origin, successor })).toEqual(FILED)
    })
  },
)
