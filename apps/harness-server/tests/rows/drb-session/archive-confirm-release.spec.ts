// @module-tag slow
// Starts the release tree: a schedule an agent made archives into a DRB only once its owner confirmed it on the schedule.
import { mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import type { ScheduleJobDetail } from '@omne-harness/schedule-contract'
import { scheduleCarriersKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import { onReleaseTreeRuns, type ReleaseTree } from '../../support/release-tree.ts'
import {
  archiveDelivery,
  archivesIn,
  detailsOf,
  fastTime,
  ownerContext,
  products,
  scheduled,
  scheduledByAgent,
  script,
  succeeded,
} from './archive-tree.ts'

/** What stands open for the owner from the schedule: the type, the schedule, the title, where it leads and how strong. */
async function standing(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  const owner = {
    tenant: tenantIdSchema.parse(tenant.value),
    subject: null,
    actor: { kind: 'owner' },
  }
  const read = await tree.scope
    .get(notificationInboxKey)
    ?.standing(owner as never, { kind: 'person' })
  if (read?.kind !== 'done') return read?.kind ?? 'absent'
  return read.value
    .filter(each => each.source === 'schedule.jobs')
    .map(({ type, subject, title, locator, level }) => ({ type, subject, title, locator, level }))
}

const shown = async (tree: ReleaseTree, schedule: string) =>
  succeeded(await tree.cli(['schedule', 'show', '--schedule', schedule]))
/** The owner's word on the archive, at the revision the schedule is read at now. */
async function confirm(tree: ReleaseTree, schedule: string, ...more: string[]) {
  const revision = String((await shown(tree, schedule))['revision'])
  const at = ['schedule', 'confirm-archive', '--schedule', schedule, '--revision', revision]
  return tree.cli([...at, ...more])
}
const stampOf = (detail: ScheduleJobDetail) =>
  (detail.slot?.scheduledAt ?? '').slice(0, 19).replaceAll('-', '').replaceAll(':', '')

describe('S-DRB23: the archive of a schedule an agent made waits for its owner', () => {
  it(
    'waits and tells the owner until the owner confirms on the schedule; then the periods owed are kept once each as the owner; a withdrawal and another target wait again, and what was kept stays',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'drb-archive-confirm-')))
      const directory = join(root, '成品库')
      const options = {
        permission: 'bypass-permissions',
        collaboration: 'auto-drive' as const,
        script: answeringDecisions(script, () => ({ criterion: 'holds' })),
        time: fastTime(),
        rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
      }
      await onReleaseTreeRuns(options, [
        async tree => {
          const services = tree.scope.get(drbKey) as DrbServices
          const { tenant, principal } = tree.registrar()
          const asker = { tenant: drbTenantOf(tenant)!, principal }
          const made = await services.manage.create(
            asker,
            { kind: 'person', principal: 'erin' },
            {
              title: '代理的回信',
              purpose: 'agent 建的安排归档到这里',
              scope: '',
              members: [
                { ref: await products(tree, root), role: { name: '成品库', purpose: '成品' } },
              ],
              request: 'make-agent-replies',
            },
          )
          if (made.kind !== 'done') throw new Error(JSON.stringify(made))
          const drb = made.value.drb.id
          const target = `${drb}:成品库.keep:daily.md`
          const me = ownerContext(tree).actor.actorRef

          // A schedule a person made needs no confirmation and has none to give.
          const mine = await scheduled(tree, 'replies-mine', drb, 1, true)
          const refusedMine = await confirm(tree, mine)
          expect([
            'archive' in (await shown(tree, mine)),
            refusedMine.result?.['outcome'],
            (refusedMine.result?.['body'] as { code?: string } | undefined)?.code,
          ]).toEqual([false, 'invalid', 'invalid_transition'])

          // An agent makes one: the tool tells it the owner must confirm, and the owner has one thing to handle.
          const byAgent = await scheduledByAgent(tree, 'replies-by-agent', drb, 2)
          const schedule = byAgent.schedule
          const item = {
            type: 'archive.awaiting',
            subject: schedule,
            title: '「replies-by-agent」每期的成果要归档，等你确认一次',
            locator: { kind: 'schedule', ref: schedule },
            level: 'strong',
          }
          expect([
            byAgent.answered['archive'],
            (await shown(tree, schedule))['archive'],
            await standing(tree),
          ]).toEqual([
            {
              state: 'awaiting',
              target,
              next: 'the owner confirms this archive once on the schedule; until then each period waits and nothing is stored',
            },
            { state: 'awaiting', target },
            [item],
          ])

          // Both periods publish; their archives wait, round after round, and nothing is stored.
          const waiting = await archivesIn(tree, schedule, 'pending', 2)
          await sleep(1_500)
          const still = await detailsOf(tree, schedule)
          const archives = (details: readonly ScheduleJobDetail[]) =>
            details.map(detail => {
              const archive = detail.deliveries?.find(each => each.item === 'archive')
              return [archive?.state, archive?.refusal]
            })
          expect([waiting.length, archives(still), readdirSync(directory)]).toEqual([
            2,
            [
              ['pending', null],
              ['pending', null],
            ],
            [],
          ])

          // The owner confirms once: both periods owed are kept, one file each, as the owner.
          const confirmed = succeeded(await confirm(tree, schedule, '--action-id', 'confirm-1'))
          expect(confirmed['archive']).toMatchObject({ state: 'confirmed', target, by: me })
          const kept = await archivesIn(tree, schedule, 'handed', 2)
          const files = () => readdirSync(directory).sort()
          expect([files(), await standing(tree)]).toEqual([
            kept.map(detail => `daily-${stampOf(detail)}Z.md`).sort(),
            [],
          ])
          const record = await services.manage.history(asker, drb, 1, 50)
          if (record.kind !== 'done') throw new Error(JSON.stringify(record))
          expect(
            record.value.flatMap(entry =>
              entry.what.kind === 'operation' ? [[entry.what.operation, entry.by]] : [],
            ),
          ).toEqual([
            ['keep', { kind: 'person', principal: me }],
            ['keep', { kind: 'person', principal: me }],
          ])

          // Handing a period again recalls it; the same confirmation sent again is the same one.
          const carrier = tree.scope
            .get(scheduleCarriersKey)
            ?.delivery({ kind: 'archive', ref: 'drb' })
          const view = (await detailsOf(tree, schedule))[0]!
          const author = {
            kind: 'agent',
            actorRef: 'agent',
            originatingSessionRef: byAgent.session,
            originatingCallRef: 'call',
          } as const
          const again = { ...archiveDelivery(tree, view), author }
          const handedRef = view.deliveries?.find(each => each.item === 'archive')?.ref
          const resent = await tree.cli([
            'schedule',
            'confirm-archive',
            '--schedule',
            schedule,
            '--revision',
            String(Number(confirmed['revision']) - 1),
            '--action-id',
            'confirm-1',
            '--query',
          ])
          expect([
            await carrier?.hand(again),
            files().length,
            succeeded(resent)['archive'],
          ]).toEqual([{ kind: 'taken', ref: handedRef }, 2, confirmed['archive']])

          // Another target under the same schedule was not confirmed: a period into it waits.
          const elsewhere = { ...again, target: `${drb}:成品库.keep:other.md` }
          const later = '2030-01-01T00:00:00.000Z' as never
          const next = { ...again.result, ref: `${again.result.ref}/next`, scheduledAt: later }
          expect([await carrier?.hand(elsewhere), files().length]).toEqual([
            { kind: 'unavailable' },
            2,
          ])

          // The owner withdraws: a further period waits again, the owner is told again, and what was kept stays.
          const withdrawn = succeeded(await confirm(tree, schedule, '--withdraw'))
          expect([
            withdrawn['archive'],
            await carrier?.hand({ ...again, result: next }),
            files().length,
            await standing(tree),
          ]).toEqual([{ state: 'awaiting', target }, { kind: 'unavailable' }, 2, [item]])

          // Confirmed again, that period is kept as the owner too.
          succeeded(await confirm(tree, schedule))
          const third = await carrier?.hand({ ...again, result: next })
          expect([third?.kind, files().length, await standing(tree)]).toEqual(['taken', 3, []])
        },
      ])
    },
  )
})
