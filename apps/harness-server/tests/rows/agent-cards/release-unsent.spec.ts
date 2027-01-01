// @module-tag slow
// The Agent saved that it asks a person, and the card never reached HITL: the person still gets it, once.
import { expect, it } from 'vitest'
import type { ToolHitlHost } from '../../../src/rows/tool-hitl/host.ts'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  toolCalls,
  toolCallsByRequest,
  toolResults,
  unsettledExecutions,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'

const echoOnce = toolCallsByRequest(asked => {
  if (asked.said.some(each => each.calls.length > 0)) return []
  const call = JSON.stringify({
    command: 'execute',
    intent: 'test call',
    params: { script: 'echo unsent-done', outside: 'host' },
  })
  return [{ id: 'call_unsent', tool: 'Shell', arguments: call }]
})
const options = { script: echoOnce, permission: 'auto_permission' }

type Application = Extract<
  Awaited<ReturnType<ToolHitlHost['tenant']>>,
  { kind: 'ready' }
>['tenant']['application']

/** Puts a host in place of the tree's own, and gives back how to restore it. */
function withHost(tree: ReleaseTree, change: (real: ToolHitlHost) => Partial<ToolHitlHost>) {
  const real = tree.hitl.host
  if (real === null) throw new Error('no HITL host')
  tree.hitl.host = { ...real, ...change(real) }
  return () => {
    tree.hitl.host = real
  }
}

/** Every registration is lost on its way: nothing is written and nobody knows. */
function losingRegistrations(tree: ReleaseTree) {
  let lost = 0
  const registerRequest: Application['registerRequest'] = async (_access, { operation }) => {
    lost += 1
    return { kind: 'unknown', operationRef: operation }
  }
  const restore = withHost(tree, real => ({
    async tenant(text) {
      const at = await real.tenant(text)
      if (at.kind !== 'ready') return at
      const application = { ...at.tenant.application, registerRequest }
      return { ...at, tenant: { ...at.tenant, application } }
    },
  }))
  return { lost: () => lost, restore }
}

async function cancelRun(tree: ReleaseTree, session: string) {
  const started = (await historyOf(tree, session)).find(entry => entry.kind === 'run.started')
  const run = String(started?.payload['run'])
  const ids = ['--session', session, '--run', run]
  const cancelled = await tree.cli(['cancel-run', ...ids, '--urgency', 'force'])
  expect(cancelled.status, cancelled.stderr).toBe(0)
}

async function released(tree: ReleaseTree, session: string) {
  const card = await pendingCard(tree, session, 'the call nobody was asked about yet')
  await answerCard(tree, card, ['--option', 'allow-once'], 'reply-unsent')
  const entries = await pollUntil(
    'the Run to end',
    () => historyOf(tree, session),
    value => value.some(entry => entry.kind === 'run.terminal'),
  )
  expect(toolResults(entries).join('\n')).toContain('unsent-done')
  expect(toolCalls(tree.storageRoot).filter(row => row.tool === 'Shell')).toHaveLength(1)
  const cards = await tree.cards({ sessionRef: session, states: ['pending', 'decided'] })
  expect(cards.map(item => item.card.kind)).toEqual(['decided'])
}

it(
  'a card saved as the service stops, and never registered, reaches the person after the restart, once',
  { timeout: 120_000 },
  async () => {
    let session = ''
    await onReleaseTreeRuns(options, [
      async tree => {
        let asked = 0
        withHost(tree, () => ({
          async tenant() {
            asked += 1
            return { kind: 'unavailable', diagnostic: 'test: stopping' }
          },
        }))
        session = await tree.startSession('start: unsent')
        await pollUntil(
          'the Agent to ask',
          async () => asked,
          n => n > 0,
        )
      },
      tree => released(tree, session),
    ])
  },
)

it(
  'a card whose registration was lost reaches the person in the same run of the service, once',
  { timeout: 120_000 },
  async () => {
    await onReleaseTree(options, async tree => {
      const registrations = losingRegistrations(tree)
      const session = await tree.startSession('start: lost')
      await pollUntil(
        'a lost registration',
        async () => registrations.lost(),
        n => n > 0,
      )
      registrations.restore()
      await released(tree, session)
    })
  },
)

it(
  'a Run whose card was never registered ends when it is cancelled, and leaves no card',
  { timeout: 120_000 },
  async () => {
    await onReleaseTree(options, async tree => {
      const registrations = losingRegistrations(tree)
      const session = await tree.startSession('start: cancelled')
      await pollUntil(
        'a lost registration',
        async () => registrations.lost(),
        n => n > 0,
      )
      await cancelRun(tree, session)
      await pollUntil(
        'the Run to end cancelled',
        () => historyOf(tree, session),
        value => value.some(entry => entry.kind === 'run.terminal'),
      )
      await pollUntil(
        'the execution to settle',
        async () => unsettledExecutions(tree.storageRoot, session),
        open => open === 0,
      )
      registrations.restore()
      expect(await tree.cards({ sessionRef: session })).toEqual([])
      expect(toolCalls(tree.storageRoot).filter(row => row.tool === 'Shell')).toEqual([])
    })
  },
)
