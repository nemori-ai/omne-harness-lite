// @module-tag slow
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  TIERED_KIND,
  tenantIdSchema,
  tieredDefaults,
  type ChannelDelivery,
  type TieredParams,
} from '@omne-harness/notification-contract'
import {
  notificationChannelsKey,
  notificationDestinationsKey,
  notificationInboxKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { UNIT_ORIGIN_OWNER } from '@omne-harness/notification-session'
import { runtimeContextTenantScopeKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import { tenantScopeIssuerOf } from '../../../src/entry/principals.ts'
import { createStandingItemsReader } from '../../../src/rows/notification/standing.ts'
import { defineRow } from '../../../src/row.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type AddedRow,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const PERSON = { kind: 'person' } as const
const DAY = 86_400_000
const call = (command: string, params: Record<string, unknown>) =>
  JSON.stringify({ command, params })

/** A channel that keeps what it was handed: each delivery is one reminder a recipient got. */
function probeChannel(got: ChannelDelivery[]): AddedRow {
  return {
    id: 'probe-channel',
    plugin: 'probeChannel',
    config: {},
    definition: defineRow({
      row: 'probe-channel',
      implementation: 'contract-double',
      manifest: { provides: [], injects: [notificationChannelsKey], sameProviderGroup: null },
      lifecycle: { kind: 'none' },
      plugin: {
        inject: [notificationChannelsKey],
        apply(ctx: Context) {
          ctx.get(notificationChannelsKey)?.register({
            name: 'probe' as never,
            label: 'Probe',
            address: { hint: 'empty', accepts: address => address === '' },
            leavesSystem: false,
            defaultMinIntervalMs: 0,
            async deliver(delivery) {
              got.push(delivery)
              return { kind: 'delivered' }
            },
          })
        },
      },
    }),
  }
}

/** The tenant of the tree, as notifications name it. */
function tenantIn(tree: ReleaseTree) {
  const text = tenantCodec.encode(tree.registrar().tenant)
  if (!text.ok) throw new Error('fixture: the tenant')
  return tenantIdSchema.parse(text.value)
}

/** A model that posts under a name, subscribes strongly to the posts of a session, or holds its turn until a file is there. */
const script = toolCallsByRequest(asked => {
  if (asked.last === undefined || asked.last.from === 'tool') return []
  const said = asked.last.text
  const subscribed = /subscribe to ([0-9a-f]{64})/u.exec(said)?.[1]
  if (subscribed !== undefined)
    return [
      {
        id: `call_subscribe_${subscribed.slice(0, 8)}`,
        tool: 'Notifications',
        arguments: call('subscribe', {
          source: 'agent.posts',
          type: 'routine',
          level: 'strong',
          scope: { kind: 'subject', equals: subscribed },
          note: 'take note',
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
  if (said.includes('remind me of strong ones at once'))
    return [
      {
        id: 'call_strategy_now',
        tool: 'Notifications',
        arguments: call('strategy', { action: 'set', params: tieredDefaults(60) }),
      },
    ]
  const held = /wait for ([a-z0-9-]+)/u.exec(said)?.[1]
  if (held !== undefined)
    return [
      {
        id: `call_wait_${held}`,
        tool: 'Shell',
        arguments: JSON.stringify({
          command: 'execute',
          intent: 'wait for a file',
          params: { script: `while [ ! -f ${held} ]; do sleep 0.1; done; echo ${held}` },
        }),
      },
    ]
  return []
})

/** The standing items notifications publish about themselves for the tenant of the tree. */
function ownStanding(tree: ReleaseTree) {
  const principal = tenantScopeIssuerOf(tree.env)(tree.registrar().tenant)
  if (principal === undefined) throw new Error('fixture: the tenant-level scope')
  const reader = createStandingItemsReader<unknown>({
    scope: () => tree.scope.get(runtimeContextTenantScopeKey),
    principal: async () => principal,
  })
  return async () => {
    const read = await reader.read(tenantIn(tree))
    return read.kind === 'ok'
      ? read.items.filter(item => item.source === 'notification.system')
      : read.kind
  }
}

/** What `list-standing` of `notification/v2` answers the owner over the wire, of this group's own items. */
async function standingOnTheWire(tree: ReleaseTree) {
  const tenant = savedTenant(tree.home)
  const answered = await fetch(
    `http://127.0.0.1:${String(tree.port)}/api/notification/v2/list-standing`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${savedLoginProof(tree.home)}`,
        'omne-acting-tenant': tenant,
        'content-type': 'application/json',
        'omne-message-id': `standing-${String(Date.now())}`,
        'omne-contract-revision': '2',
      },
      body: JSON.stringify({ tenant, recipient: PERSON }),
    },
  )
  const reply = (await answered.json()) as {
    outcome: string
    body?: { items: readonly Readonly<Record<string, unknown>>[] }
  }
  const own = reply.body?.items.filter(item => item['source'] === 'notification.system')
  return { status: answered.status, outcome: reply.outcome, own }
}

/** A plugin whose strategy kind answers nothing usable: its plan throws. */
const BROKEN_KIND = {
  'plugin.json': JSON.stringify({
    schema: 1,
    name: 'broken',
    summary: 'A strategy kind whose plan throws.',
    server: {
      members: [
        {
          point: 'notification.strategies',
          key: 'broken.always',
          module: 'strategy.js',
          export: 'strategy',
        },
      ],
    },
  }),
  'strategy.js': [
    'export function strategy() {',
    '  return {',
    '    title: "Always throws",',
    '    batches: () => [{ name: "all", boundMs: 3600000 }],',
    '    batchOf: () => "all",',
    '    validate: () => ({ kind: "usable" }),',
    '    plan: () => { throw new Error("no plan today") },',
    '  }',
    '}',
    '',
  ].join('\n'),
}

const count = (entries: readonly Entry[], kind: string) =>
  entries.filter(entry => entry.kind === kind).length
const isUnitInput = (entry: Entry) =>
  entry.kind === 'message.system_reminder' &&
  (entry.payload as { source?: { owner?: unknown } }).source?.owner === UNIT_ORIGIN_OWNER
const wokenIn = (entries: readonly Entry[]) => entries.filter(isUnitInput).length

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
/** Each reminder of a notification as what it carried and when it was formed, on the clock of the tree. A beat that only counts standing items, such as a calendar source out of reach here, carries none; quiet hours do not hold it yet (#2882). */
const reminded = (got: readonly ChannelDelivery[]) =>
  got
    .filter(({ unit }) => unit.members.length > 0)
    .map(({ unit }) => ({
      carried: unit.members.map(member => member.eventId.split('.').at(-1)),
      at: unit.formedAt,
    }))

describe('the attention strategy of a recipient on the release tree', () => {
  it(
    'scenes 9 and 10: what a person put into a weekly batch waits for Monday 09:00 or its bound; at night only the type written to break through reminds at once',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const got: ChannelDelivery[] = []
      const time = simulatedTime({ wall: Date.parse('2026-12-02T10:00:00.000Z') })
      time.run({ speed: 1 })
      const options = {
        script,
        permission: 'bypass-permissions',
        time: { source: time.source, protocol: 'simulated-clock' },
        addedRows: [probeChannel(got)],
      } as const
      const exitCode = await onReleaseTree(options, async tree => {
        const asOwner = { tenant: tenantIn(tree), subject: null, actor: { kind: 'owner' } } as const
        const choose = async (params: TieredParams) =>
          expect(
            await tree.scope
              .get(notificationSubscriptionsKey)
              ?.setStrategy(asOwner, PERSON, { kind: TIERED_KIND, params }),
          ).toMatchObject({ kind: 'done', recalled: false })
        const post = async (event: string) => {
          const sent = await tree.cli(['notification', 'send', '--title', event, '--event', event])
          expect(sent.status, sent.stderr).toBe(0)
        }
        const done = async (event: string) => {
          const marked = await tree.cli(['notification', 'done', '--event', event])
          expect(marked.status, marked.stderr).toBe(0)
        }
        /** Every reminder so far, in order: what each carried and the minute it was formed in. */
        const reminders = async (expected: readonly (readonly [string, string])[]) => {
          const all = await pollUntil(
            `${String(expected.length)} reminders`,
            () => reminded(got),
            now => now.length >= expected.length,
          )
          expect(all.map(({ carried, at }) => [carried.join(','), at.slice(0, 16)])).toEqual(
            expected,
          )
        }
        const added = await tree.scope.get(notificationDestinationsKey)?.add(asOwner, {
          recipient: PERSON,
          channel: 'probe' as never,
          address: '',
          minLevel: 'weak',
        })
        expect(added).toMatchObject({ kind: 'done' })

        const weekly = (boundMs: number): TieredParams => ({
          ...tieredDefaults(60),
          batches: [
            ...tieredDefaults(60).batches,
            {
              name: 'weekly',
              schedule: { kind: 'weekly', weekdays: [1], times: ['09:00'] },
              boundMs,
            },
          ],
          assign: [{ source: 'owner.posts', type: 'post', scope: null, batch: 'weekly' }],
        })
        await choose(weekly(8 * DAY))
        await post('news1')
        await sleep(1500)
        time.setWall(Date.parse('2026-12-07T09:00:00.000Z'))
        const monday = ['news1', '2026-12-07T09:00'] as const
        await reminders([monday])
        await done('news1')

        await post('news2')
        await choose(weekly(DAY))
        time.setWall(Date.parse('2026-12-08T08:00:00.000Z'))
        await sleep(1500)
        time.setWall(Date.parse('2026-12-08T09:01:00.000Z'))
        // Its bound ends a day after the switch on Monday 09:00: not at 08:00, and at the first look after.
        const atBound = ['news2', '2026-12-08T09:01'] as const
        await reminders([monday, atBound])
        await done('news2')

        await choose({
          ...tieredDefaults(60),
          quiet: [
            {
              weekdays: [0, 1, 2, 3, 4, 5, 6],
              from: '22:00',
              to: '08:00',
              breakthrough: { named: false, types: [{ source: 'owner.posts', type: 'post' }] },
            },
          ],
        })
        time.setWall(Date.parse('2026-12-08T23:00:00.000Z'))
        const writer = await tree.startSession('post now: weak1')
        await settled(tree, writer, 1)
        await post('failed1')
        const atNight = ['failed1', '2026-12-08T23:00'] as const
        await reminders([monday, atBound, atNight])
        await done('failed1')
        time.setWall(Date.parse('2026-12-09T08:00:00.000Z'))
        await reminders([monday, atBound, atNight, ['weak1', '2026-12-09T08:00']])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'scene 12: an agent that holds while busy takes no strong one into the turn in progress, takes it when the turn ends, and takes it at the bound when the turn runs past it',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const options = {
        script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        rowConfig: { 'notification-session': { minIntervalMs: 0 } },
      } as const
      const exitCode = await onReleaseTree(options, async tree => {
        const writer = await tree.startSession('you write posts when asked')
        await settled(tree, writer, 1)
        const reader = await tree.startSession(`subscribe to ${writer}`)
        await settled(tree, reader, 1)
        const own = { kind: 'agent', ref: reader } as const
        const asReader = {
          tenant: tenantIn(tree),
          subject: null,
          actor: { kind: 'agent', recipient: own },
        } as const
        const hold = async (boundMs: number) => {
          const params: TieredParams = {
            ...tieredDefaults(60),
            batches: [{ name: 'beat', schedule: { kind: 'every', minutes: 60 }, boundMs }],
            holdWhenBusy: true,
          }
          const set = await tree.scope
            .get(notificationSubscriptionsKey)
            ?.setStrategy(asReader, own, { kind: TIERED_KIND, params })
          expect(set).toMatchObject({ kind: 'done' })
        }
        const go = (name: string) =>
          writeFileSync(join(dirname(tree.storageRoot), 'workspace', name), '')
        const positions = (entries: readonly Entry[]) => ({
          input: entries.findLastIndex(isUnitInput),
          ended: entries.findLastIndex(entry => entry.kind === 'run.terminal'),
        })

        await hold(60 * 60_000)
        await say(tree, reader, 'wait for go-1')
        await pollUntil(
          'the turn of the reader to begin',
          () => historyOf(tree, reader),
          entries => count(entries, 'run.started') === 2,
        )
        await say(tree, writer, 'post now: p1')
        await settled(tree, writer, 2)
        await sleep(2000)
        expect(wokenIn(await historyOf(tree, reader))).toBe(0)
        go('go-1')
        const after = await pollUntil(
          'the held notification to reach the reader',
          () => historyOf(tree, reader),
          entries => wokenIn(entries) === 1,
        )
        // The input stands after the end of the turn that was in progress when it arrived.
        expect(count(after.slice(0, after.findIndex(isUnitInput)), 'run.terminal')).toBe(2)
        await settled(tree, reader, 3)

        await hold(3000)
        await say(tree, reader, 'wait for go-2')
        await pollUntil(
          'the next turn of the reader to begin',
          () => historyOf(tree, reader),
          entries => count(entries, 'run.started') === 4,
        )
        await say(tree, writer, 'post now: p2')
        const past = await pollUntil(
          'the notification to reach the reader at its bound',
          () => historyOf(tree, reader),
          entries => wokenIn(entries) === 2,
        )
        expect(positions(past).input).toBeGreaterThan(positions(past).ended)
        expect(count(past, 'run.terminal')).toBe(3)
        go('go-2')
        await settled(tree, reader, 4)
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'scene 11: under a wake ceiling of one an hour an agent is refused strong-at-once with the ceiling named, gets the first strong one at once, and the next ones together at the next allowed wake',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const time = simulatedTime({ wall: Date.parse('2026-12-02T10:00:00.000Z') })
      time.run({ speed: 1 })
      const options = {
        script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        time: { source: time.source, protocol: 'simulated-clock' },
        rowConfig: { 'notification-session': { minIntervalMs: 0 } },
      } as const
      const exitCode = await onReleaseTree(options, async tree => {
        const writer = await tree.startSession('you write posts when asked')
        await settled(tree, writer, 1)
        const reader = await tree.startSession(`subscribe to ${writer}`)
        await settled(tree, reader, 1)
        const asOwner = { tenant: tenantIn(tree), subject: null, actor: { kind: 'owner' } } as const
        const ceiling = { windowMs: 3_600_000, max: 1 }
        const set = await tree.scope
          .get(notificationSubscriptionsKey)
          ?.setCeiling(asOwner, { kind: 'agent', ref: reader }, ceiling)
        expect(set).toMatchObject({ kind: 'done', value: { ceiling } })

        await say(tree, reader, 'remind me of strong ones at once')
        const refusal = toolResults(await settled(tree, reader, 2)).at(-1)
        expect(refusal).toContain('more often than the 1 per 60 minutes the owner allows')

        const inputs = async (n: number) => {
          const entries = await pollUntil(
            `${String(n)} inputs from notifications`,
            () => historyOf(tree, reader),
            now => wokenIn(now) >= n,
          )
          return entries.filter(isUnitInput).map(entry => JSON.stringify(entry.payload))
        }
        await say(tree, writer, 'post now: p1')
        const first = await inputs(1)
        expect(first).toHaveLength(1)
        expect(first[0]).toContain('Title: p1')
        await settled(tree, reader, 3)
        // An input said while the writer's run is still ending joins that run: wait for it to end first.
        await settled(tree, writer, 2)
        await say(tree, writer, 'post now: p2')
        await settled(tree, writer, 3)
        await say(tree, writer, 'post now: p3')
        await settled(tree, writer, 4)
        time.setWall(Date.parse('2026-12-02T10:30:00.000Z'))
        await say(tree, writer, 'post now: p4')
        await settled(tree, writer, 5)
        time.setWall(Date.parse('2026-12-02T11:01:00.000Z'))
        const all = await inputs(2)
        // One input in the first hour. The one of the next hour is one unit of everything due:
        // what the hour held, and the first one again, which nobody settled.
        expect(all).toHaveLength(2)
        expect(all[1]).toContain('4 notification(s) wait in the inbox of this session')
        for (const name of ['p1', 'p2', 'p3', 'p4']) expect(all[1]).toContain(`.${name}\\"`)
        expect(all[1]).toContain('wake@2026-12-02T11:01')
        await settled(tree, reader, 4)
        time.setWall(Date.parse('2026-12-02T11:40:00.000Z'))
        await say(tree, writer, 'post now: p5')
        await settled(tree, writer, 6)
        time.setWall(Date.parse('2026-12-02T12:02:00.000Z'))
        const later = await inputs(3)
        expect(later).toHaveLength(3)
        expect(later[2]).toContain('.p5\\"')
        expect(later[2]).toContain('wake@2026-12-02T12:0')
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'scene 13: when the strategy kind a plugin brought throws, its recipient is reminded by the default and the tenant has a standing item that says so',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const got: ChannelDelivery[] = []
      const options = {
        script,
        permission: 'bypass-permissions',
        addedRows: [probeChannel(got)],
      } as const
      const exitCode = await onReleaseTree(options, async tree => {
        const asOwner = { tenant: tenantIn(tree), subject: null, actor: { kind: 'owner' } } as const
        const made = await uploadPlugin(
          tree.clients.assets,
          tenantOf(savedTenant(tree.home)),
          'broken',
          BROKEN_KIND,
        )
        expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        const subscriptions = tree.scope.get(notificationSubscriptionsKey)
        const chosen = { kind: 'broken.always', params: {} }
        await pollUntil(
          'the kind of the plugin to be on the point for the tenant',
          () => subscriptions?.setStrategy(asOwner, PERSON, chosen),
          set => set?.kind === 'done',
        )
        const added = await tree.scope.get(notificationDestinationsKey)?.add(asOwner, {
          recipient: PERSON,
          channel: 'probe' as never,
          address: '',
          minLevel: 'weak',
        })
        expect(added).toMatchObject({ kind: 'done' })
        const standing = ownStanding(tree)
        expect(await standing()).toEqual([])

        const sent = await tree.cli([
          'notification',
          'send',
          '--title',
          'still',
          '--event',
          'still',
        ])
        expect(sent.status, sent.stderr).toBe(0)
        const first = await pollUntil(
          'a reminder',
          () => reminded(got),
          all => all.length >= 1,
        )
        expect(first.map(({ carried }) => carried)).toEqual([['still']])
        const unavailable = await pollUntil(
          'the standing item of the strategy',
          standing,
          items => Array.isArray(items) && items.length > 0,
        )
        expect(unavailable).toEqual([
          expect.objectContaining({
            type: 'strategy-unavailable',
            title: '你选的提醒方式「Always throws」用不了，现在照默认的方式提醒',
          }),
        ])
        const [open] = unavailable as readonly Readonly<Record<string, unknown>>[]
        expect(await standingOnTheWire(tree)).toEqual({
          status: 200,
          outcome: 'succeeded',
          own: [{ ...open, level: 'weak' }],
        })
        expect(await subscriptions?.setStrategy(asOwner, PERSON, null)).toMatchObject({
          kind: 'done',
        })
        expect(
          await pollUntil('the standing item to settle', standing, items => items.length === 0),
        ).toEqual([])
        expect(await standingOnTheWire(tree)).toEqual({
          status: 200,
          outcome: 'succeeded',
          own: [],
        })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'scene 15: a notification a person snoozed for an hour is in the inbox and in no reminder until then, and is reminded then',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const got: ChannelDelivery[] = []
      const time = simulatedTime({ wall: Date.parse('2026-12-02T10:00:00.000Z') })
      time.run({ speed: 1 })
      const options = {
        script,
        permission: 'bypass-permissions',
        time: { source: time.source, protocol: 'simulated-clock' },
        addedRows: [probeChannel(got)],
      } as const
      const exitCode = await onReleaseTree(options, async tree => {
        const asOwner = { tenant: tenantIn(tree), subject: null, actor: { kind: 'owner' } } as const
        const added = await tree.scope.get(notificationDestinationsKey)?.add(asOwner, {
          recipient: PERSON,
          channel: 'probe' as never,
          address: '',
          minLevel: 'weak',
        })
        expect(added).toMatchObject({ kind: 'done' })
        const sent = await tree.cli([
          'notification',
          'send',
          '--title',
          'later',
          '--event',
          'later',
        ])
        expect(sent.status, sent.stderr).toBe(0)
        const seen = async (n: number) =>
          (
            await pollUntil(
              `${String(n)} reminders`,
              () => reminded(got),
              all => all.length >= n,
            )
          ).map(({ carried, at }) => [carried.join(','), at.slice(0, 16)])
        expect(await seen(1)).toEqual([['later', '2026-12-02T10:00']])

        const ref = {
          recipient: PERSON,
          identity: { tenant: asOwner.tenant, source: 'owner.posts', eventId: 'later' },
        }
        const until = '2026-12-02T11:30:00.000Z'
        const snoozed = await tree.scope
          .get(notificationInboxKey)
          ?.snooze(asOwner, ref as never, until as never)
        expect(snoozed).toMatchObject({ kind: 'done', value: { snoozedUntil: until } })
        // Two beats pass and it is in none of them; it is still in the inbox.
        time.setWall(Date.parse('2026-12-02T11:01:00.000Z'))
        const listed = await tree.cli(['notification', 'list'])
        expect(listed.stdout).toContain('later')
        time.setWall(Date.parse('2026-12-02T11:30:00.000Z'))
        expect(await seen(2)).toEqual([
          ['later', '2026-12-02T10:00'],
          ['later', '2026-12-02T11:30'],
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})
