// @module-tag slow
// Starts the release tree: what the person hears of a workflow is its own end, never its inner steps.
import { describe, expect, it } from 'vitest'
import type { Dispatch } from '@omne-harness/dispatch-contract'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import {
  notificationInboxKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { agents, plan, plannedFollowing, type PlannedCall } from '../../support/planned-model.ts'
import { onReleaseTree, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import { registryAs } from './release-support.ts'

const PERSON = { kind: 'person' } as const
const leave = { to: 'end' }
const end = {
  kind: 'finish',
  reply: "'all parts are in'",
  exits: { vetoed: { to: 'end', back: 'budget' } },
}
const GIVES_UP = {
  start: 'take',
  vars: {},
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'give_up' } } },
    give_up: { kind: 'fail', reason: "'the items are not there'" },
  },
}
const run = (graph: object): PlannedCall => ({
  tool: 'DynamicWorkflow',
  arguments: {
    command: 'run',
    intent: 'run the workflow',
    params: { graph, input: 'the eight items' },
  },
})
/** One step hands work to two agents; the first hands a part to another agent and runs a workflow that fails. */
const DEEP = plan([
  agents('dispatch', { mode: 'delegate', agent: 'coding', instruction: 'the smallest part' }),
  run(GIVES_UP),
])
const FANOUT = {
  start: 'take',
  vars: {},
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'fan' } } },
    fan: {
      kind: 'map',
      over: `[${JSON.stringify(DEEP)}, "a small part"]`,
      join: 'settle',
      body: {
        start: 'ask',
        vars: {},
        nodes: {
          ask: {
            kind: 'agent',
            agent: '"general-purpose"',
            instruction: 'item',
            exits: {
              report: { to: 'back' },
              failed: { to: 'back' },
              withdrawn: { to: 'back' },
              blocked: { to: 'back' },
            },
          },
          back: { kind: 'return', value: 'item' },
        },
      },
      exits: { done: leave },
    },
    end,
  },
}

const owner = (tenant: string) =>
  ({ tenant: tenantIdSchema.parse(tenant), subject: null, actor: { kind: 'owner' } }) as const
/** The types of what the person was told of dispatches, in order. */
async function told(tree: ReleaseTree, tenant: string) {
  const page = await tree.scope
    .get(notificationInboxKey)
    ?.list(owner(tenant), { recipient: PERSON, filter: 'all', after: null, limit: 50 })
  if (page?.kind !== 'done') throw new Error(JSON.stringify(page))
  return page.value.entries
    .filter(entry => entry.source === 'dispatch.reports')
    .map(entry => entry.type)
    .sort()
}

describe('what a workflow tells the person (DP-23)', () => {
  it(
    'its inner steps, at every depth, done or failed, leave nothing in the inbox; the workflow leaves one, done or failed; a person who asked for its steps hears them',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const options = { script: plannedFollowing, permission: 'bypass-permissions' } as const
      const exitCode = await onReleaseTree(options, async tree => {
        const parent = await tree.startSession('the parts to gather')
        const { tenant } = (await registryAs(tree, parent)).ctx
        /** Everything this session dispatched and everything below it. */
        const under = async (session: string): Promise<Dispatch[]> => {
          const made = await (await registryAs(tree, session)).made()
          const begun = made.filter(each => each.state !== 'accepted')
          const below = await Promise.all(begun.map(each => under(each.session)))
          return [...made, ...below.flat()]
        }
        const ended = (what: string, count: number) =>
          pollUntil(
            what,
            () => under(parent),
            all => all.length === count && all.every(each => each.notice === 'taken'),
          )
        const send = async (graph: object) => {
          const sent = await tree.cli([
            'send-input',
            '--session',
            parent,
            '--text',
            plan([run(graph)]),
          ])
          expect(sent.status, sent.stderr).toBe(0)
        }

        await send(FANOUT)
        const all = await ended('the workflow and its four steps to be told', 5)
        expect(await told(tree, tenant)).toEqual(['delivered'])
        expect(all.map(each => [each.mode, each.state, each.isInnerStep]).sort()).toEqual([
          ['delegate', 'reported', true],
          ['delegate', 'reported', true],
          ['delegate', 'reported', true],
          ['workflow', 'failed', true],
          ['workflow', 'reported', false],
        ])

        await send(GIVES_UP)
        await ended('the workflow that fails to be told', 6)
        expect(await told(tree, tenant)).toEqual(['delivered', 'failed'])

        const asked = await tree.scope.get(notificationSubscriptionsKey)?.set(owner(tenant), {
          recipient: PERSON,
          source: 'dispatch.reports',
          type: 'step-failed',
          scope: { kind: 'all' },
          level: 'weak',
          note: null,
          term: { kind: 'standing' },
        } as never)
        expect(asked).toMatchObject({ kind: 'done' })
        await send(FANOUT)
        await ended('the same workflow to be told again', 11)
        expect(await told(tree, tenant)).toEqual([
          'delivered',
          'delivered',
          'failed',
          'step-failed',
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})
