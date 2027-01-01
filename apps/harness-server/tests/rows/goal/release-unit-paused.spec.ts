// @module-tag slow
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import { expect, it } from 'vitest'
import { UNIT_PAUSE_KEY, type EndPausedRun } from '../../../src/unit-gate.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, toolCallsThenText } from '../../support/release-tree.ts'
import { treeOf } from '../media-intake/support.ts'
import { DRAFT } from './journey.ts'

type Goal = Readonly<{ state: { status: string; reason?: string | null } }>

it(
  'a round Session ends because its unit is paused, which no check of the goal sees, stops the goal and tells the person why',
  { timeout: 300_000 },
  async () => {
    const answers = toolCallsThenText(() => [])
    let holding = false
    const { promise: over, resolve: letGo } = Promise.withResolvers<void>()
    const { promise: held, resolve: holds } = Promise.withResolvers<void>()
    await onReleaseTree(
      {
        script: answeringDecisions(
          async request => {
            if (holding) {
              holds()
              await over
            }
            return answers(request)
          },
          () => ({ criterion: 'fails' }),
        ),
        permission: 'bypass-permissions',
      },
      async tree => {
        const session = await settledSession(tree, 'hello')
        const tenant = savedTenant(tree.home)
        const where = { tenant: tenantOf(tenant), session: sessionRef(session) }
        const { goal } = tree.clients
        holding = true
        const proposal = { kind: 'set', draft: treeOf(DRAFT) }
        const set = await goal['write-goal']({
          ...where,
          operation: 'op-set-1',
          proposal,
          words: null,
        } as never)
        expect(set).toMatchObject({ outcome: 'succeeded' })
        await held

        const pausing = tree.scope.get(UNIT_PAUSE_KEY) as unknown as EndPausedRun
        const end = await pausing({ tenant, session }, { interruptions: 3, traced: null })
        expect(await end()).toEqual({ kind: 'ended' })
        const read = async () =>
          ((await goal['read-goal'](where as never)) as unknown as { body?: { goal?: Goal } }).body
            ?.goal
        const stopped = await pollUntil(
          'the goal to stop',
          read,
          seen => seen?.state.status === 'paused',
        )
        expect(JSON.stringify(stopped?.state)).toContain('意外退出')

        const asOwner = {
          tenant: tenantIdSchema.parse(tenant),
          subject: null,
          actor: { kind: 'owner' },
        } as const
        const told = await pollUntil(
          'the person to be told',
          async () => {
            const page = await tree.scope.get(notificationInboxKey)?.list(asOwner, {
              recipient: { kind: 'person' },
              filter: 'all',
              after: null,
              limit: 50,
            })
            const entries = page?.kind === 'done' ? page.value.entries : []
            return entries.filter(({ source }) => source === 'goal.closures')
          },
          entries => entries.length > 0,
        )
        expect(told.map(({ type }) => type)).toEqual(['waits'])
        letGo()
      },
    )
  },
)
