// @module-tag slow
// Starts the release tree: a member whose kind cannot finish the release at once is a standing item of the owner till the retry settles it.
import { describe, expect, it } from 'vitest'
import type { DrbId, DrbServices, ResourceKind } from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import {
  scheduleProgramsKey,
  type ScheduleProgramsService,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { onReleaseTree, toolCallsByRequest, type ReleaseTree } from '../../support/release-tree.ts'

const KIND = 'test.settling'
/** A kind for this test only: its first settle cannot finish, every later one does. */
function settlingKind(): Readonly<{ kind: ResourceKind; asked: () => number }> {
  let asked = 0
  const kind: ResourceKind = {
    title: 'Test settling',
    reference: 'anything',
    resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a test thing' }),
    availability: async () => ({ state: 'ready' }),
    operations: async () => ({ state: 'supported', value: [] }),
    changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
    contributes: async () => ({ roots: [], layer: [] }),
    settle: async () => {
      asked += 1
      return asked === 1
        ? { state: 'basis-unavailable', reason: 'the far side is not there yet' }
        : { state: 'done' }
    },
  }
  return { kind, asked: () => asked }
}

const PERSON = { kind: 'person' } as const
const OWNER = { kind: 'person', principal: 'owner' } as const

const askerOf = (tree: ReleaseTree) => {
  const { tenant, principal } = tree.registrar()
  return { tenant: drbTenantOf(tenant)!, principal }
}

function owner(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  return { tenant: tenantIdSchema.parse(tenant.value), subject: null, actor: { kind: 'owner' } }
}

/** What stands open for the owner from DRB: the type, the DRB, the title and how strong. */
async function standing(tree: ReleaseTree) {
  const read = await tree.scope.get(notificationInboxKey)?.standing(owner(tree) as never, PERSON)
  if (read?.kind !== 'done') return read?.kind ?? 'absent'
  return read.value
    .filter(each => each.source === 'drb.drbs')
    .map(({ type, subject, title, level }) => ({ type, subject, title, level }))
}

/** What a look at the DRB says is not settled yet: the member and the event. */
async function pendingOf(services: DrbServices, tree: ReleaseTree, id: DrbId) {
  const shown = await services.manage.show(askerOf(tree), id)
  if (shown.kind !== 'done') return shown.kind
  return [shown.value.standing, shown.value.pending.map(each => [each.member, each.event])]
}

/** Runs the program of the settle retry once, as the schedule would for the deployment. */
async function settleOnce(tree: ReleaseTree) {
  const programs = tree.scope.get(scheduleProgramsKey) as ScheduleProgramsService
  const program = programs.get('drb.settle', null)
  if (program === undefined) throw new Error('no program drb.settle for the deployment')
  const signal = new AbortController().signal
  const context = { signal, jobId: 'job-settle', principal: { kind: 'system' } } as const
  return program.run({}, context as never)
}

describe('a settle that a release left on the release tree', () => {
  it(
    'stands for the owner as 收尾没收完 naming the member, shows on the DRB as not settled, and is gone once drb.settle runs',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
        const settling = settlingKind()
        putResourceKind(tree.scope, KIND, settling.kind)
        const services = tree.scope.get(drbKey) as DrbServices
        const made = await services.manage.create(askerOf(tree), OWNER, {
          title: 'poster',
          purpose: 'a poster for the spring event',
          scope: '',
          members: [
            { ref: { kind: KIND, identity: 'far' }, role: { name: 'outbox', purpose: 'mail' } },
          ],
          request: 'make-poster',
        })
        if (made.kind !== 'done') throw new Error(JSON.stringify(made))
        const id = made.value.drb.id
        const before = await standing(tree)
        const impact = await services.close.impact(askerOf(tree), id, 'release')
        if (impact.kind !== 'done') throw new Error(JSON.stringify(impact))
        const released = await services.close.release(askerOf(tree), OWNER, id, impact.value.basis)
        const left = [await standing(tree), await pendingOf(services, tree, id)]
        const ran = await settleOnce(tree)
        expect({
          before,
          released: released.kind === 'done' ? released.value.pending : released.kind,
          left,
          ran,
          after: [await standing(tree), await pendingOf(services, tree, id)],
          asked: settling.asked(),
        }).toEqual({
          before: [],
          released: ['outbox'],
          left: [
            [
              {
                type: 'drb.unsettled',
                subject: id,
                title: '「poster」收尾没收完：还差 outbox',
                level: 'strong',
              },
            ],
            ['released', [['m1', 'release']]],
          ],
          ran: { result: true },
          after: [[], ['released', []]],
          asked: 2,
        })
      })
      expect(exitCode).toBe(0)
    },
  )
})
