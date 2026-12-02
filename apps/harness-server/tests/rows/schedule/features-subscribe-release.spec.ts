// @module-tag slow
// C701, C702: a test system feature is subscribed by two tenants on the release tree; each gets its own Job at the
// same original time, a second subscription is refused, new parameters reach only the future, a cancelled one stops.
import type { Context } from '@deepseek-ai/cordis'
import type { ScheduleFeature } from '@omne-harness/schedule-contract'
import {
  placeScheduleFeature,
  scheduleProgramsKey,
  type ScheduleProgramsService,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { scheduleProtocol } from '@omne-harness/schedule-protocol'
import type { TenantId } from '@omne-harness/legal-identity'
import { createClient } from '@omne-harness/sdk/core'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { encodeInstant, type Instant } from '@omne-harness/utc-instant'
import { describe, expect, it } from 'vitest'
import { defineRow } from '../../../src/row.ts'
import { savedTenant } from '../../r9/support.ts'
import { otherTenant } from '../../self-extension/support.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  type AddedRow,
} from '../../support/release-tree.ts'

const FEATURE: ScheduleFeature = {
  name: 'test.ping',
  version: 1,
  title: '测试系统功能',
  description: '每五分钟跑一次探针程序，带上参数里的备注。',
  controllable: true,
  parameters: { note: { kind: 'string', title: '备注', default: 'hello' } },
  staggerWindowMs: 120_000,
  policyVersion: 'p1',
  template: parameters =>
    ({
      recurrence: {
        kind: 'cron',
        expression: '*/5 * * * *',
        begin: '2027-01-01T00:00:00',
        until: null,
      },
      limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
      binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
      calendarOverlay: null,
      purpose: {
        kind: 'execution',
        work: { kind: 'program', programRef: 'probe', input: { note: parameters['note'] ?? '' } },
        scope: { kind: 'fleet' },
        catchUp: { kind: 'none' },
        overlap: 'parallel',
        misfire: null,
      },
    }) as unknown as ReturnType<ScheduleFeature['template']>,
}

type Ran = Readonly<{ job: string; note: unknown }>

function testFeatureRow(ran: Ran[]): AddedRow {
  return {
    id: 'test-feature',
    plugin: 'testFeature',
    config: {},
    definition: defineRow({
      row: 'test-feature',
      implementation: 'contract-double',
      manifest: { provides: [], injects: [scheduleProgramsKey], sameProviderGroup: null },
      lifecycle: { kind: 'none' },
      plugin: {
        inject: [scheduleProgramsKey],
        apply(ctx: Context) {
          const programs = ctx.get(scheduleProgramsKey) as ScheduleProgramsService
          programs.register({
            name: 'probe',
            run: async (input, { jobId }) => {
              ran.push({ job: jobId, note: (input as { note?: unknown }).note })
              return { result: true }
            },
          })
          placeScheduleFeature(ctx, FEATURE)
        },
      },
    }),
  }
}

type Client = ReturnType<typeof scheduleClient>
const scheduleClient = (port: number, home: string) =>
  createClient(scheduleProtocol, protocolTransport(originOf(port), savedCredentials(home)))
/** An answer as text: its instants written as the protocol writes them. */
const instantsWritten = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return value
  if (typeof (value as { toJSON?: unknown }).toJSON === 'function')
    return encodeInstant(value as Instant)
  if (Array.isArray(value)) return value.map(instantsWritten)
  return Object.fromEntries(
    Object.entries(value).map(([key, each]) => [key, instantsWritten(each)]),
  )
}
const answerText = (value: unknown): string => JSON.stringify(instantsWritten(value))
const textOf = (at: unknown): string => (typeof at === 'string' ? at : encodeInstant(at as Instant))
type Answer = Readonly<{ outcome: string; body?: unknown }>
const succeeded = (answer: Answer): Record<string, unknown> => {
  expect(answer.outcome, answerText(answer)).toBe('succeeded')
  return answer.body as Record<string, unknown>
}

type Tree = Readonly<{ kind: 'object'; entries: readonly { key: string; value: unknown }[] }>
/** Flat parameters as the protocol carries them: a JSON tree. */
const objectTree = (plain: Readonly<Record<string, string>>): Tree => ({
  kind: 'object',
  entries: Object.entries(plain).map(([key, value]) => ({ key, value: { kind: 'string', value } })),
})
const plainOf = (given: unknown): Record<string, unknown> =>
  Object.fromEntries(
    (given as Tree).entries.map(({ key, value }) => [key, (value as { value: unknown }).value]),
  )
const parametersOf = (body: Record<string, unknown>) =>
  plainOf((body['subscription'] as { parameters: unknown }).parameters)

type Slot = Readonly<{ at: string; job: string | null }>
async function slots(client: Client, tenant: TenantId, schedule: string): Promise<Slot[]> {
  const answer = (await client['list-jobs']({
    tenant,
    schedule,
    cursor: null,
    limit: 100,
  } as never)) as Answer
  if (answer.outcome !== 'succeeded') return []
  return ((answer.body as { items: Record<string, unknown>[] }).items ?? [])
    .filter(item => item['kind'] === 'slot')
    .map(item => ({
      at: textOf(item['at']),
      job: (item['job'] as { job?: string } | null)?.job ?? null,
    }))
}
const accepted = (all: readonly Slot[]) => all.filter(each => each.job !== null)

describe('system features on the release tree', () => {
  it(
    'two tenants subscribe to one test feature: each gets its own Job at the same original time, a second subscription is refused, new parameters reach only the future, and a cancelled one stops while the other goes on',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const ran: Ran[] = []
      const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
      time.run({ speed: 60 })
      const exitCode = await onReleaseTree(
        {
          script: toolCallsThenText(() => []),
          time: { source: time.source, protocol: 'simulated-clock' },
          addedRows: [testFeatureRow(ran)],
          rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
        },
        async tree => {
          const a = scheduleClient(tree.port, tree.home)
          const aTenant = tree.registrar().tenant
          const other = await otherTenant(tree, 'grace')
          const b = scheduleClient(tree.port, other.home)
          const bTenant = tenantOf(savedTenant(other.home))

          const listed = succeeded(
            (await a['list-features']({ tenant: aTenant } as never)) as Answer,
          )
          expect((listed['items'] as { name: string }[]).map(each => each.name)).toEqual([
            'drb.idle-check',
            'drb.settle',
            'test.ping',
          ])

          const subscribe = async (
            client: Client,
            tenant: TenantId,
            id: string,
            parameters: object,
          ) =>
            (await client['subscribe-feature']({
              tenant,
              subscribeId: id,
              feature: 'test.ping',
              parameters: objectTree(parameters as Record<string, string>),
            } as never)) as Answer
          const mine = succeeded(await subscribe(a, aTenant, 'a-1', { note: 'A' }))
          const theirs = succeeded(await subscribe(b, bTenant, 'b-1', {}))
          const subscription = mine['subscription'] as { staggerOffsetMs: number }
          expect(mine['subscription']).toMatchObject({
            feature: 'test.ping',
            featureVersion: 1,
            policyVersion: 'p1',
          })
          expect([parametersOf(mine), parametersOf(theirs)]).toEqual([
            { note: 'A' },
            { note: 'hello' },
          ])
          const next = mine['next'] as { at: unknown; dueAt?: unknown }
          const offset = subscription.staggerOffsetMs
          expect(offset).toBeLessThan(120_000)
          const theirOffset = (theirs['subscription'] as { staggerOffsetMs: number })
            .staggerOffsetMs
          expect(Math.max(offset, theirOffset), 'two subscriptions are staggered').toBeGreaterThan(
            0,
          )
          expect(Date.parse(textOf(next.dueAt ?? next.at)) - Date.parse(textOf(next.at))).toBe(
            offset,
          )

          const again = await subscribe(a, aTenant, 'a-2', { note: 'twice' })
          expect(again.outcome).toBe('conflict')
          expect(answerText(again)).toContain('already_subscribed')

          const aSchedule = String(mine['schedule'])
          const bSchedule = String(theirs['schedule'])
          const both = await pollUntil(
            'a Job for each tenant',
            async () => ({
              a: accepted(await slots(a, aTenant, aSchedule)),
              b: accepted(await slots(b, bTenant, bSchedule)),
            }),
            // The simulated clock runs fast: under load one tenant may be a period ahead, so wait for a time both have.
            got => got.a.some(mine => got.b.some(theirs => theirs.at === mine.at)),
          )
          const first = both.a.find(mine => both.b.some(theirs => theirs.at === mine.at))!.at
          expect(both.b.map(each => each.at)).toContain(first)
          const notes = new Set(ran.map(each => each.note))
          expect([...notes].sort()).toEqual(['A', 'hello'])
          // Scanned again and again: still one Job per tenant for that original time.
          await new Promise(resolve => setTimeout(resolve, 15_000))
          const aLater = accepted(await slots(a, aTenant, aSchedule)).filter(
            each => each.at === first,
          )
          const bLater = accepted(await slots(b, bTenant, bSchedule)).filter(
            each => each.at === first,
          )
          expect([aLater.length, bLater.length]).toEqual([1, 1])

          const changed = succeeded(
            (await a['change-subscription']({
              tenant: aTenant,
              actionId: 'a-c1',
              schedule: aSchedule,
              revision: Number(mine['revision']),
              parameters: objectTree({ note: 'A2' }),
            } as never)) as Answer,
          )
          expect(changed['subscription']).toMatchObject({ staggerOffsetMs: offset })
          expect(parametersOf(changed)).toEqual({ note: 'A2' })
          const shown = succeeded(
            (await b['read-schedule']({ tenant: bTenant, schedule: bSchedule } as never)) as Answer,
          )
          const stopped = succeeded(
            (await b['manage-schedule']({
              tenant: bTenant,
              actionId: 'b-stop',
              schedule: bSchedule,
              revision: Number(shown['revision']),
              action: { kind: 'stop', reason: null },
            } as never)) as Answer,
          )
          expect(stopped['control']).toBe('stopped')
          const bJobs = accepted(await slots(b, bTenant, bSchedule)).length
          await pollUntil(
            'the new parameters to reach a Job',
            () => ran.map(each => each.note),
            all => all.includes('A2'),
          )
          expect(accepted(await slots(b, bTenant, bSchedule)).length).toBe(bJobs)
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
