// @module-tag slow
// A block a plugin keeps for a session is told on both sides of a handoff.
import { list } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { PORTS_POINT, type PortItem } from '@omne-harness/plugin-host-local'
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { until } from '../../support/listening.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { blockIn } from '../../support/reminder-blocks.ts'

const POINT = 'session.context-blocks'
const KEY = 'seats.focus'
const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADDING = 'memo '.repeat(8_000)

/** What the code of the plugin asks of the port it is lent. */
async function storage(tree: ReleaseTree, method: string, input: object) {
  const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
  const ports = list<PortItem>(registry, PORTS_POINT, 'storage', [])
  const port = ports.kind === 'read' ? ports.items[0]?.entry.item : undefined
  const lent = port?.make({ principal: null, tenant: savedTenant(tree.home), plugin: 'seats' })
  const answer = await lent?.[method]?.(input as never)
  if (answer?.outcome !== 'done') throw new Error(`${method}: ${JSON.stringify(answer)}`)
  return answer.value
}

async function publish(tree: ReleaseTree) {
  const tenant = savedTenant(tree.home)
  const made = await uploadPlugin(tree.clients.assets, tenantOf(tenant), 'seats', {
    'plugin.json': JSON.stringify({
      schema: 1,
      name: 'seats',
      summary: 'Who sits where.',
      server: { members: [{ point: POINT, key: KEY, data: { from: 'focus' } }] },
    }),
  })
  expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
  await until(
    () => {
      const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
      const read = list(registry, POINT, KEY, ['tenant', tenant])
      return read.kind === 'read' && read.items.length === 1
    },
    'the block to come',
    20_000,
  )
}

/** The agent fills its context until it hands off; from then on it answers each request with a word. */
function untilHandedOff(after: Asked[]): GatewayScript {
  let steps = 0
  return ({ asked }) => {
    if (asked.mentions(BATON)) after.push(asked)
    else steps += 1
    if (steps > 90) throw new Error('the long conversation did not hand off')
    const on = after.length === 0
    const serving = { model: asked.model, provider: 'Moonshot AI' }
    const call = {
      index: 0,
      id: `call_${String(steps)}`,
      type: 'function',
      function: { name: 'Ask', arguments: '{"command":"unknown-command","params":{}}' },
    }
    const said = { content: on ? `STEP ${String(steps)}: ${PADDING}` : 'done' }
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        { ...serving, choices: [{ delta: said }] },
        ...(on ? [{ ...serving, choices: [{ delta: { tool_calls: [call] } }] }] : []),
        { choices: [{ delta: {}, finish_reason: on ? 'tool_calls' : 'stop' }] },
      ]),
    }
  }
}

const count = (entries: readonly Entry[], kind: string): number =>
  entries.filter(entry => entry.kind === kind).length
const runsEnded = (tree: ReleaseTree, session: string, least: number) =>
  pollUntil(
    `${session} to end run ${String(least)}`,
    () => historyOf(tree, session),
    entries => count(entries, 'run.terminal') >= least,
  )

it(
  'after a handoff the agent is told what the plugin kept for it before, and what the plugin keeps since',
  { timeout: 480_000 },
  async () => {
    const after: Asked[] = []
    const options = {
      script: untilHandedOff(after),
      permission: 'bypass-permissions',
      model: 'moonshotai/kimi-k2.7-code',
      compactionTriggerPercent: '20',
      unacknowledgedResults: 8,
    }
    await onReleaseTree(options, async tree => {
      await publish(tree)
      const session = await tree.startSession(`Find out who sits where. ${PADDING}`)
      const key = `focus/${session}`
      await storage(tree, 'put', { key, value: { writer: 'one' } })
      await runsEnded(tree, session, 2)
      expect(blockIn(after[0], KEY)).toEqual({ value: { writer: 'one' } })

      await storage(tree, 'put', { key, value: { writer: 'two' } })
      const sent = await tree.cli(['send-input', '--session', session, '--text', 'and now?'])
      expect(sent.status, sent.stderr).toBe(0)
      await runsEnded(tree, session, 3)
      expect(blockIn(after.at(-1), KEY)).toEqual({ value: { writer: 'two' } })
    })
  },
)
