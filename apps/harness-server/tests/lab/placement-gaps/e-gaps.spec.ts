// @module-tag slow
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TENANT_UNIT_DOMAIN } from '../../../src/unit-gate.ts'
import {
  PLACES,
  startLabDaemon,
  until,
  type LabDaemon,
  type Placed,
} from '../../support/lab-placement.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  calendarDistribution,
  createSessionOnSlot,
  fastRound,
  fastUnderBoth,
  findChildSession,
  historyHasText,
  installPullSource,
  installPushChannel,
  jsonTreeOf,
  listBackgroundCallIds,
  notificationCall,
  placeSlotsFast,
  readEntries,
  sendUserInput,
  settleUntil,
  sleep,
  startGroupEHook,
  stopOpenBackgroundCalls,
  systemHolderSlot,
  terminalRuns,
  workerPidOf,
  type GroupEHook,
} from './e-support.ts'

const K1_4_DRAFT = {
  command: 'draft',
  params: {
    reason: 'owner confirms archive first',
    definition: {
      label: '每日纪要 k1-4',
      recurrence: {
        kind: 'cron',
        expression: '0 9 * * *',
        begin: '2027-01-01T00:00:00',
        until: null,
      },
      limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
      purpose: {
        kind: 'execution',
        work: {
          kind: 'agent',
          instruction: {
            purpose: '整理每日纪要',
            criteria: [{ statement: '最后一条回复是每日纪要', evidence: { kind: 'activity' } }],
          },
          session: { mode: 'new' },
          resultPolicy: {
            archive: {
              kind: 'provider',
              providerRef: 'drb',
              targetRef: 'drb_1:成品库.keep:k14.md',
            },
          },
        },
        scope: { kind: 'fleet' },
        catchUp: { kind: 'none' },
        overlap: 'skip',
        misfire: null,
      },
    },
  },
}

const SCRIPT = {
  steps: [
    {
      when: { has: ['trigger-k1-1-send'], lacks: ['call_k1_1_send'] },
      call: [
        {
          id: 'call_k1_1_send',
          tool: 'Notifications',
          arguments: { command: 'send', params: { id: 'k1-1-post', title: 'k1-1-urgent' } },
        },
      ],
    },
    { when: { has: ['trigger-k1-1-send', 'call_k1_1_send'] }, say: 'sent-k1-1' },
    {
      when: { has: ['child-work-k1-2'], lacks: ['trigger-k1-2-dispatch'] },
      say: 'k1-2-child-finished',
    },
    {
      when: { has: ['trigger-k1-2-dispatch'], lacks: ['call_k1_2_dispatch'] },
      call: [
        {
          id: 'call_k1_2_dispatch',
          tool: 'Agents',
          arguments: {
            command: 'dispatch',
            intent: 'k1-2 work',
            params: { mode: 'delegate', agent: 'coding', instruction: 'child-work-k1-2' },
          },
        },
      ],
    },
    { when: { has: ['trigger-k1-2-dispatch', 'call_k1_2_dispatch'] }, say: 'k1-2-parent-ack' },
    {
      when: { has: ['child-work-ue-3'], lacks: ['trigger-ue-3-dispatch'] },
      say: 'ue-3-child-finished',
    },
    {
      when: { has: ['trigger-ue-3-dispatch'], lacks: ['call_ue_3_dispatch'] },
      call: [
        {
          id: 'call_ue_3_dispatch',
          tool: 'Agents',
          arguments: {
            command: 'dispatch',
            intent: 'ue-3 work',
            params: { mode: 'delegate', agent: 'coding', instruction: 'child-work-ue-3' },
          },
        },
      ],
    },
    { when: { has: ['trigger-ue-3-dispatch', 'call_ue_3_dispatch'] }, say: 'ue-3-parent-ack' },
    {
      when: { has: ['trigger-ue-3-nudge'], lacks: ['call_ue_3_nudge'] },
      call: [
        {
          id: 'call_ue_3_nudge',
          tool: 'Agents',
          arguments: { command: 'list', params: { dispatch: 'started' } },
        },
      ],
    },
    { when: { has: ['trigger-ue-3-nudge', 'call_ue_3_nudge'] }, say: 'nudged-ue-3' },
    {
      when: { has: ['trigger-k1-3-warm'], lacks: ['purpose-k1-3-goal'] },
      say: 'warmed-k1-3',
    },
    { when: { has: ['purpose-k1-3-goal'] }, say: 'done-k1-3-goal' },
    {
      when: { has: ['trigger-k1-4-draft'], lacks: ['call_k1_4_draft'] },
      call: [{ id: 'call_k1_4_draft', tool: 'Schedules', arguments: K1_4_DRAFT }],
    },
    { when: { has: ['trigger-k1-4-draft', 'call_k1_4_draft'] }, say: 'drafted-k1-4' },
    {
      when: { has: ['hold-k1-6-turn'], lacks: ['ack-k1-6-held'] },
      delayMs: 2_500,
      say: 'k1-6-first-turn-done',
    },
    { when: { has: ['ack-k1-6-held'] }, say: 'heard-k1-6-held' },
    {
      when: { has: ['trigger-k1-6-send'], lacks: ['call_k1_6_send'] },
      call: [
        {
          id: 'call_k1_6_send',
          tool: 'Notifications',
          arguments: { command: 'send', params: { id: 'k1-6-post', title: 'k1-6-held' } },
        },
      ],
    },
    { when: { has: ['trigger-k1-6-send', 'call_k1_6_send'] }, say: 'sent-k1-6' },
  ],
}

async function inboxEntriesOf(world: Placed, source: string) {
  const listed = await notificationCall(world, 'list-inbox', {
    recipient: { kind: 'person' },
    filter: 'all',
    after: null,
    limit: 50,
  })
  const entries = (listed.body['entries'] ?? []) as readonly {
    source?: string
    type?: string
    title?: string
  }[]
  return entries
    .filter(item => item.source === source)
    .map(item => ({ source: item.source, type: item.type, title: item.title }))
}

describe('placement gaps: group e (notification, dispatch, goal, schedule, calendar)', () => {
  let hook: GroupEHook
  let lab: LabDaemon

  beforeAll(async () => {
    hook = await startGroupEHook()
    lab = await startLabDaemon({
      prefix: 'lab-placement-gaps-e',
      script: SCRIPT,
      distribution: calendarDistribution(hook.origin),
      serveArgs: ['--readiness-timeout-ms', '300000'],
    })
  }, 360_000)

  afterAll(async () => {
    await hook.close()
    expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
  }, 60_000)

  it.fails(
    'K1-5: when calendar supply risks change on the system-unit worker, a tenant held on another worker also delivers the supply risk reminder',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const sysSlot = await systemHolderSlot(lab)
      const apartTenant = sysSlot === 1 ? 2 : 1
      const apartSession = [1, 2, 3].find(s => s !== sysSlot && s !== apartTenant) ?? 3
      const togetherWorld = await placeSlotsFast(
        lab,
        'together',
        { tenant: sysSlot, first: sysSlot, second: sysSlot },
        'k1-5',
      )
      const apartWorld = await placeSlotsFast(
        lab,
        'apart',
        { tenant: apartTenant, first: apartSession, second: apartSession },
        'k1-5',
      )
      for (const [world, slot] of [
        [togetherWorld, sysSlot],
        [apartWorld, apartTenant],
      ] as const) {
        const opened = await world.clients(slot).assets['describe-setting']({
          tenant: tenantOf(world.tenant),
          owner: { kind: 'asset', category: 'model-provider', name: 'openrouter' },
          item: 'model-reasoning-efforts',
        })
        expect(opened.outcome).toBe('succeeded')
        await installPushChannel(world, hook.host)
        const sub = await notificationCall(world, 'set-subscription', {
          recipient: { kind: 'person' },
          source: 'calendar.supply',
          type: 'supply-failing',
          scope: { kind: 'all' },
          level: 'strong',
          note: null,
          term: { kind: 'standing' },
        })
        expect(sub.outcome).toBe('succeeded')
      }
      await sleep(1_800)
      hook.failCalendarSources()
      await until(
        () => hook.pushesFor(togetherWorld.tenant).length >= 1,
        'the tenant on the system-unit worker to receive the calendar risk push',
        15_000,
      )
      await settleUntil(() => hook.pushesFor(apartWorld.tenant).length >= 1, 5_000)
      expect({
        apartPushed: hook.pushesFor(apartWorld.tenant).length > 0,
      }).toEqual({
        apartPushed: hook.pushesFor(togetherWorld.tenant).length > 0,
      })
    },
  )

  it.fails(
    'K1-1: when an agent sends a notification on another worker, the tenant holder delivers it without waiting for an unrelated trigger',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await fastUnderBoth(lab, 'k1-1', async world => {
        await installPushChannel(world, hook.host)
        const sub = await notificationCall(world, 'set-subscription', {
          recipient: { kind: 'person' },
          source: 'agent.posts',
          type: 'routine',
          scope: { kind: 'all' },
          level: 'strong',
          note: null,
          term: { kind: 'standing' },
        })
        expect(sub.outcome).toBe('succeeded')
        await sleep(2_000)
        const entries = await fastRound(world, world.first, 'trigger-k1-1-send')
        expect(historyHasText(entries, 'sent-k1-1')).toBe(true)
        await settleUntil(() => hook.pushesFor(world.tenant).length >= 1, 5_000)
        return { pushed: hook.pushesFor(world.tenant).map(item => item.title) }
      })
      expect(seen.together).toEqual({ pushed: ['k1-1-urgent'] })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it.fails(
    'K1-2: when an agent dispatches work on another worker after the tenant holder marked the tenant quiet, periodic reconciliation still settles the dispatch',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await fastUnderBoth(lab, 'k1-2', async world => {
        await sleep(6_000)
        try {
          const entries = await fastRound(world, world.first, 'trigger-k1-2-dispatch')
          expect(historyHasText(entries, 'k1-2-parent-ack')).toBe(true)
          await settleUntil(
            async () => (await inboxEntriesOf(world, 'dispatch.reports')).length >= 1,
            6_000,
          )
          return {
            reports: (await inboxEntriesOf(world, 'dispatch.reports')).map(item => item.type),
          }
        } finally {
          await stopOpenBackgroundCalls(world, world.first)
        }
      })
      expect(seen.together).toEqual({ reports: ['delivered'] })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it.fails(
    'K3-13: when the tenant holder hands over a dispatch report, it reaches the dispatching tool call even when that call lives in another worker slot',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await fastUnderBoth(lab, 'ue-3', async world => {
        const tenantSlot = PLACES[world.placement].tenant
        const nudger = await createSessionOnSlot(world, tenantSlot)
        await sleep(2_500)
        try {
          const entries = await fastRound(world, world.first, 'trigger-ue-3-dispatch')
          expect(historyHasText(entries, 'ue-3-parent-ack')).toBe(true)
          let childSession: string | undefined
          await until(
            async () => {
              childSession = await findChildSession(world, [world.first, world.second, nudger])
              return childSession !== undefined
            },
            'the dispatched child session to be created',
            15_000,
          )
          await until(
            async () => terminalRuns(await readEntries(world, childSession!)) >= 1,
            'the dispatched child session to finish its run',
            25_000,
          )
          await fastRound(world, nudger, 'trigger-ue-3-nudge')
          await until(
            async () => (await inboxEntriesOf(world, 'dispatch.reports')).length >= 1,
            'the tenant holder to reconcile the dispatch report',
            25_000,
          )
          await settleUntil(
            async () => (await listBackgroundCallIds(world, world.first)).length === 0,
            4_000,
          )
          return {
            reconciledInInbox: (await inboxEntriesOf(world, 'dispatch.reports')).map(
              item => item.type,
            ),
            openBackgroundCalls: (await listBackgroundCallIds(world, world.first)).length,
          }
        } finally {
          await stopOpenBackgroundCalls(world, world.first)
        }
      })
      expect(seen.together).toEqual({ reconciledInInbox: ['delivered'], openBackgroundCalls: 0 })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it.fails(
    'K1-3: when a goal owes a rerun batch written on another worker after the tenant holder marked the tenant quiet, periodic reconciliation still runs the batch and settles the goal',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await fastUnderBoth(lab, 'k1-3', async world => {
        await fastRound(world, world.first, 'trigger-k1-3-warm')
        await sleep(5_500)
        const where = { tenant: tenantOf(world.tenant), session: sessionRef(world.first) }
        const draft = {
          purpose: 'purpose-k1-3-goal',
          criteria: [{ statement: '验收脚本通过', evidence: { kind: 'rerun', command: 'true' } }],
        }
        const set = await world.clients().goal['write-goal']({
          ...where,
          operation: 'op-k1-3-set',
          proposal: { kind: 'set', draft: jsonTreeOf(draft) },
          words: null,
        } as never)
        expect(set).toMatchObject({ outcome: 'succeeded' })
        await settleUntil(async () => {
          const read = await world.clients().goal['read-goal'](where)
          return read.outcome === 'succeeded' && read.body.goal?.state.status === 'settled'
        }, 7_500)
        const finalRead = await world.clients().goal['read-goal'](where)
        if (finalRead.outcome !== 'succeeded')
          throw new Error(`read-goal failed: ${finalRead.outcome}`)
        return {
          status: finalRead.body.goal?.state.status ?? null,
          outcome: finalRead.body.goal?.state.outcome ?? null,
        }
      })
      expect(seen.together).toEqual({ status: 'settled', outcome: { kind: 'achieved' } })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it.fails(
    'K1-4: when an agent creates a schedule awaiting archive confirmation on another worker, the tenant holder recomputes and delivers the standing reminder',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await fastUnderBoth(lab, 'k1-4', async world => {
        await installPushChannel(world, hook.host)
        const entries = await fastRound(world, world.first, 'trigger-k1-4-draft')
        expect(historyHasText(entries, 'done Schedules draft')).toBe(true)
        await settleUntil(() => hook.pushesFor(world.tenant).length >= 1, 5_000)
        return { pushed: hook.pushesFor(world.tenant).map(item => item.title) }
      })
      expect(seen.together).toEqual({
        pushed: ['「每日纪要 k1-4」每期的成果要归档，等你确认一次'],
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it.fails(
    'K1-6: when a busy session on another worker finishes its turn, the tenant holder immediately delivers the strong notification held for that session',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await fastUnderBoth(lab, 'k1-6', async world => {
        const tenantSlot = PLACES[world.placement].tenant
        const sender = await createSessionOnSlot(world, tenantSlot)
        await sendUserInput(world, world.second, 'hold-k1-6-turn')
        await until(async () => {
          const entries = await readEntries(world, world.second)
          return entries.some(e => e.kind === 'run.started') && terminalRuns(entries) === 0
        }, 'the target session to be mid-turn')
        const sub = await notificationCall(world, 'set-subscription', {
          recipient: { kind: 'agent', ref: world.second },
          source: 'agent.posts',
          type: 'routine',
          scope: { kind: 'all' },
          level: 'strong',
          note: 'ack-k1-6-held',
          term: { kind: 'standing' },
        })
        expect(sub.outcome).toBe('succeeded')
        const posted = await fastRound(world, sender, 'trigger-k1-6-send')
        expect(historyHasText(posted, 'sent-k1-6')).toBe(true)
        await until(
          async () => terminalRuns(await readEntries(world, world.second)) >= 1,
          'the first turn of the target session to end',
        )
        await settleUntil(
          async () => historyHasText(await readEntries(world, world.second), 'heard-k1-6-held'),
          5_000,
        )
        const finalEntries = await readEntries(world, world.second)
        return {
          heardHeld: historyHasText(finalEntries, 'heard-k1-6-held'),
        }
      })
      expect(seen.together).toEqual({ heardHeld: true })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it.fails(
    'K4-7: when a worker that already scanned an unheld tenant takes over holding it, Notification still pulls that tenant pull sources on schedule',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const openGovernance = async (world: Placed, slot: number) => {
        const res = await world.clients(slot).assets['describe-setting']({
          tenant: tenantOf(world.tenant),
          owner: { kind: 'asset', category: 'model-provider', name: 'openrouter' },
          item: 'model-reasoning-efforts',
        })
        expect(res.outcome).toBe('succeeded')
      }
      const togetherWorld = await placeSlotsFast(lab, 'together', PLACES.together, 'ue-1')
      await openGovernance(togetherWorld, PLACES.together.tenant)
      await sleep(1_800)
      hook.enqueuePull(togetherWorld.tenant, 'p1', 'steady-1')
      await installPullSource(togetherWorld, hook.host)
      const subControl = await notificationCall(togetherWorld, 'set-subscription', {
        recipient: { kind: 'person' },
        source: 'feed.items',
        type: 'item',
        scope: { kind: 'all' },
        level: 'weak',
        note: null,
        term: { kind: 'standing' },
      })
      expect(subControl.outcome).toBe('succeeded')
      await notificationCall(togetherWorld, 'set-beat', {
        recipient: { kind: 'person' },
        beat: { kind: 'every', minutes: 15 },
      })
      await until(
        async () =>
          (await inboxEntriesOf(togetherWorld, 'feed.items')).some(e => e.title === 'steady-1'),
        'the first pull on the steady holder',
        25_000,
      )
      hook.enqueuePull(togetherWorld.tenant, 'p2', 'steady-2')
      await until(
        async () =>
          (await inboxEntriesOf(togetherWorld, 'feed.items')).some(e => e.title === 'steady-2'),
        'the scheduled second pull on the steady holder',
        25_000,
      )

      const apartWorld = await placeSlotsFast(lab, 'apart', PLACES.apart, 'ue-1')
      await openGovernance(apartWorld, PLACES.apart.tenant)
      await sleep(1_800)
      hook.enqueuePull(apartWorld.tenant, 'p1', 'before-crash')
      await installPullSource(apartWorld, hook.host)

      const beforeKill2Len = lab.out().length
      const pid = workerPidOf(lab.out(), 2)
      process.kill(pid, 'SIGKILL')
      await until(
        async () => {
          await notificationCall(
            apartWorld,
            'list-inbox',
            {
              recipient: { kind: 'person' },
              filter: 'all',
              after: null,
              limit: 10,
            },
            1,
          ).catch(() => undefined)
          return (await lab.holderOf(apartWorld.tenant, TENANT_UNIT_DOMAIN)) === 'worker-1'
        },
        'worker-1 to take over holding the tenant unit',
        30_000,
      )
      await until(
        () => lab.out().slice(beforeKill2Len).includes('"child-restarted"'),
        'the killed worker to be restarted by supervision',
        30_000,
      )
      await sleep(2_000)

      const subApart = await notificationCall(apartWorld, 'set-subscription', {
        recipient: { kind: 'person' },
        source: 'feed.items',
        type: 'item',
        scope: { kind: 'all' },
        level: 'weak',
        note: null,
        term: { kind: 'standing' },
      })
      expect(subApart.outcome).toBe('succeeded')
      await notificationCall(apartWorld, 'set-beat', {
        recipient: { kind: 'person' },
        beat: { kind: 'every', minutes: 15 },
      })
      await until(
        async () =>
          (await inboxEntriesOf(apartWorld, 'feed.items')).some(e => e.title === 'before-crash'),
        'the first pull on worker-1 before crash',
        25_000,
      )

      const beforeKill1Len = lab.out().length
      const pid1 = workerPidOf(lab.out(), 1)
      process.kill(pid1, 'SIGKILL')
      await until(
        async () => {
          await notificationCall(
            apartWorld,
            'list-inbox',
            {
              recipient: { kind: 'person' },
              filter: 'all',
              after: null,
              limit: 10,
            },
            2,
          ).catch(() => undefined)
          return (await lab.holderOf(apartWorld.tenant, TENANT_UNIT_DOMAIN)) === 'worker-2'
        },
        'restarted worker-2 (whose startup scan already added this tenant to looked while worker-1 held it) to take over holding',
        30_000,
      )
      await until(
        () => lab.out().slice(beforeKill1Len).includes('"child-restarted"'),
        'killed worker-1 to be restarted by supervision',
        30_000,
      )

      hook.enqueuePull(apartWorld.tenant, 'p2', 'after-takeover')
      await settleUntil(
        async () =>
          (await inboxEntriesOf(apartWorld, 'feed.items')).some(e => e.title === 'after-takeover'),
        16_000,
      )
      const titles = (await inboxEntriesOf(apartWorld, 'feed.items')).map(e => e.title).sort()
      expect(titles).toEqual(['after-takeover', 'before-crash'])
    },
  )
})
