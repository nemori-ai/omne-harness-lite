// @module-tag slow
// Starts the release tree; a schedule archives each period's formal result into a member of a DRB.
import { mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import type { ScheduleJobDetail } from '@omne-harness/schedule-contract'
import { scheduleCarriersKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { savedTenant } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import { onReleaseTreeRuns } from '../../support/release-tree.ts'
import {
  archiveDelivery,
  asPerson,
  delivered,
  deliveriesOf,
  fastTime,
  products,
  scheduled,
  script,
} from './archive-tree.ts'

describe('S-DRB16: a schedule archives each period into the products of a DRB', () => {
  it(
    'stores each period in its own file, recalls a period asked again, and once the DRB is released the archive is refused while the publication stands',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'drb-archive-')))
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
          const person = { kind: 'person', principal: 'erin' } as const
          const made = await services.manage.create(asker, person, {
            title: '回信',
            purpose: '每天早上整理回信',
            scope: '',
            members: [
              { ref: await products(tree, root), role: { name: '成品库', purpose: '成品' } },
            ],
            request: 'make-replies',
          })
          if (made.kind !== 'done') throw new Error(JSON.stringify(made))
          const drb = made.value.drb.id

          const first = await scheduled(tree, 'replies', drb, 2)
          const two = await delivered(tree, first, 2)
          const files = readdirSync(directory).sort()
          expect([two.map(deliveriesOf), files]).toEqual([
            [
              [
                ['publication', 'handed', null],
                ['archive', 'handed', null],
              ],
              [
                ['publication', 'handed', null],
                ['archive', 'handed', null],
              ],
            ],
            two
              .map(detail => {
                const at = detail.slot?.scheduledAt ?? ''
                return `daily-${at.slice(0, 19).replaceAll('-', '').replaceAll(':', '')}Z.md`
              })
              .sort(),
          ])
          const byDue = [...two].sort((a, b) =>
            (a.slot?.scheduledAt ?? '').localeCompare(b.slot?.scheduledAt ?? ''),
          )
          const formal = (detail: ScheduleJobDetail) => {
            const where = detail.executionWhere
            const session = where?.kind === 'session' ? where.sessionRef : ''
            return `作业 ${detail.job.jobId}\n会话：${session}\n目标：achieved\n交付物：\n- CHANGELOG.md\n`
          }
          expect(files.map(file => readFileSync(join(directory, file), 'utf8'))).toEqual(
            byDue.map(formal),
          )

          const carrier = tree.scope
            .get(scheduleCarriersKey)
            ?.delivery({ kind: 'archive', ref: 'drb' })
          const again = archiveDelivery(tree, two[0]!)
          const handedRef = two[0]!.deliveries?.find(each => each.item === 'archive')?.ref
          expect([
            await carrier?.query(again),
            await carrier?.hand(again),
            readdirSync(directory).length,
          ]).toEqual([{ kind: 'taken', ref: handedRef }, { kind: 'taken', ref: handedRef }, 2])

          const ofDrb = { tenant: savedTenant(tree.home), drb }
          const impact = await asPerson(tree, 'impact', { ...ofDrb, action: 'release' })
          const closed = await asPerson(tree, 'release', { ...ofDrb, basis: impact.body['basis'] })
          expect([impact.outcome, closed.outcome], JSON.stringify([impact, closed])).toEqual([
            'succeeded',
            'succeeded',
          ])
          const later = await scheduled(tree, 'replies-after', drb, 1)
          const [refused] = await delivered(tree, later, 1)
          expect([refused && deliveriesOf(refused), readdirSync(directory).length]).toEqual([
            [
              ['publication', 'handed', null],
              [
                'archive',
                'refused',
                'released: this DRB was released: nothing is done through it any more',
              ],
            ],
            2,
          ])
        },
      ])
    },
  )
})
