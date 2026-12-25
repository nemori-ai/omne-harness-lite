// @module-tag slow
// A block a plugin keeps for a session goes on with the work of that session, whichever of its sessions the plugin names.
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
import { FILED, misfiled } from '../../support/session-columns.ts'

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

/** The agent fills its context until its session hands off; the session that goes on answers each request with a word. */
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
  'is told to the session that goes on, and what the plugin keeps for either session is the one value of the work',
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
      const origin = await tree.startSession(`Find out who sits where. ${PADDING}`)
      await storage(tree, 'put', { key: `focus/${origin}`, value: { writer: 'one' } })
      const tenant = tenantOf(savedTenant(tree.home))
      const successor = await pollUntil(
        'the session to hand off',
        async () => {
          const answer = await tree.clients.session['list-sessions']({ tenant, cursor: null })
          const sessions = answer.outcome === 'succeeded' ? answer.body.sessions : []
          return String(sessions.find(item => item.origin === origin)?.session ?? '')
        },
        found => found !== '',
      )
      await runsEnded(tree, successor, 1)

      const say = async (text: string, runs: number) => {
        // The machine that made the origin has no record of the successor: the server tells whose it is.
        const sent = await tree.cli(['send-input', '--session', successor, '--text', text])
        expect(sent.status, sent.stderr).toBe(0)
        await runsEnded(tree, successor, runs)
        return after.at(-1)
      }
      expect(blockIn(await say('who sits where?', 2), KEY)).toEqual({ value: { writer: 'one' } })

      await storage(tree, 'put', { key: `focus/${successor}`, value: { writer: 'two' } })
      expect(blockIn(await say('and now?', 3), KEY)).toEqual({ value: { writer: 'two' } })
      const own = { found: true, value: { writer: 'two' } }
      expect(await storage(tree, 'get', { key: `focus/${origin}` })).toEqual(own)
      expect(await storage(tree, 'get', { key: `focus/${successor}` })).toEqual(own)
      expect(await storage(tree, 'list', { prefix: 'focus/' })).toMatchObject({
        entries: [{ key: `focus/${origin}` }],
      })

      expect(misfiled(tree.storageRoot, { origin, successor })).toEqual(FILED)
    })
  },
)
