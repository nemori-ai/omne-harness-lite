// @module-tag slow
import { list, standingOf } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { PORTS_POINT, type PortItem } from '@omne-harness/plugin-host-local'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { savedTenant } from '../../r9/support.ts'
import { until } from '../../support/listening.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const POINT = 'session.context-blocks'
const KEY = 'seats.focus'
const FULL = 'Runtime context: the current values.'
const CHANGED = 'Runtime context: these values changed.'
const REMINDER = 'message.system_reminder'
const GONE = 'a block told before and not listed here has no value now'

/** The reminders of a request that tell the block, oldest first: which kind, what else is in it, and the value. */
function told(asked: Asked | undefined) {
  return (asked?.by('reminder') ?? [])
    .flatMap(each => each.texts)
    .filter(text => text.includes(`<block key="${KEY}"`))
    .map(text => ({
      full: text.includes(FULL),
      changed: text.includes(CHANGED),
      keys: [...text.matchAll(/<block key="([^"]+)"/gu)].map(match => match[1]),
      value: /<block key="seats\.focus"[^>]*>\n(.*)\n/u.exec(text)?.[1],
    }))
}
const snapshots = (asked: Asked | undefined) =>
  (asked?.by('reminder') ?? []).flatMap(each => each.texts).filter(text => text.includes(FULL))

/** The reminders that tell the block after the compaction in the session log: whether each tells everything. */
function tellingsAfterCompaction(history: Awaited<ReturnType<typeof historyOf>>): boolean[] {
  const at = history.findIndex(entry => entry.kind === 'message.compaction')
  return history
    .slice(at)
    .filter(entry => entry.kind === REMINDER)
    .map(entry => JSON.stringify(entry.payload))
    .filter(text => text.includes(KEY))
    .map(text => text.includes(FULL))
}

const runsEnded = (tree: ReleaseTree, session: string, least: number) =>
  pollUntil(
    `run ${least} to end`,
    () => historyOf(tree, session),
    entries => entries.filter(entry => entry.kind === 'run.terminal').length >= least,
  )

const registry = (tree: ReleaseTree) => (tree.scope.get(dynamisKey) as DynamisService).registry()

/** What the code of the plugin does through the port it is lent. */
async function keep(tree: ReleaseTree, key: string, value: unknown) {
  const ports = list<PortItem>(registry(tree), PORTS_POINT, 'storage', [])
  const port = ports.kind === 'read' ? ports.items[0]?.entry.item : undefined
  const lent = port?.make({ principal: null, tenant: savedTenant(tree.home), plugin: 'seats' })
  expect(await lent?.['put']?.({ key, value } as never)).toMatchObject({ outcome: 'done' })
}

describe('a block a plugin puts on session.context-blocks, on the release tree (SE-58)', () => {
  it(
    'reaches the model in full once, then only as it changes; in full once after a compaction and a restart; and is taken back with the plugin, also over a restart',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const requests: Asked[] = []
      const script = toolCallsByRequest(asked => (requests.push(asked), []))
      let session = ''
      let holding: unknown
      let ended = 0
      let last: ReturnType<typeof told> = []
      const whole = { full: true, value: '{"value":{"writer":"model-two"}}' }
      const say = async (tree: ReleaseTree, text: string) => {
        const sent = await tree.cli(['send-input', '--session', session, '--text', text])
        expect(sent.status, sent.stderr).toBe(0)
        await runsEnded(tree, session, ++ended)
        return requests.at(-1)
      }
      const standing = (tree: ReleaseTree, there: boolean) => {
        const mine = ['tenant', savedTenant(tree.home)]
        return until(
          () => {
            const read = list(registry(tree), POINT, KEY, mine)
            return read.kind === 'read' && (read.items.length === 1) === there
          },
          'the block to come or go',
          20_000,
        )
      }
      const enable = async (tree: ReleaseTree, enabled: boolean, operation: string) => {
        const answer = await tree.clients.assets['set-asset-enabled']({
          tenant: tenantOf(savedTenant(tree.home)),
          operation,
          holding: holding as never,
          enabled,
        })
        expect(answer.outcome, JSON.stringify(answer)).toBe('succeeded')
        await standing(tree, enabled)
      }

      await onReleaseTreeRuns(
        { script, permission: 'bypass-permissions', extraHistoryKinds: [REMINDER] },
        [
          async tree => {
            session = await tree.startSession('hello')
            await runsEnded(tree, session, ++ended)

            const point = standingOf(registry(tree), POINT, [])
            const example = point.kind === 'declared' ? point.contract.example : '{}'
            const member = JSON.parse(example.replace('notes.', 'seats.')) as { key: string }
            expect(member.key).toBe(KEY)
            const made = await uploadPlugin(
              tree.clients.assets,
              tenantOf(savedTenant(tree.home)),
              'seats',
              {
                'plugin.json': JSON.stringify({
                  schema: 1,
                  name: 'seats',
                  summary: 'Who sits where.',
                  server: { members: [member] },
                }),
              },
            )
            if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
            holding = made.body.holding
            await standing(tree, true)

            // Nothing kept: the session is as it was without the plugin.
            expect(told(await say(tree, 'nothing kept'))).toEqual([])

            await keep(tree, `focus/${session}`, { writer: 'model-one' })
            const first = told(await say(tree, 'now one is kept'))
            expect(first).toHaveLength(1)
            expect(first[0]).toMatchObject({
              full: true,
              value: '{"value":{"writer":"model-one"}}',
            })
            expect(told(await say(tree, 'nothing changed'))).toEqual(first)

            await keep(tree, `focus/${session}`, { writer: 'model-two' })
            const second = told(await say(tree, 'now another'))
            expect(second).toEqual([
              ...first,
              {
                full: false,
                changed: true,
                keys: [KEY],
                value: '{"value":{"writer":"model-two"}}',
              },
            ])

            const compacted = await tree.clients.session['compact-session']({
              tenant: tenantOf(savedTenant(tree.home)),
              session: session as never,
              controlId: 'compact-seats',
            })
            expect(compacted.outcome, JSON.stringify(compacted)).toBe('succeeded')
            const history = await runsEnded(tree, session, ++ended)
            expect(history.filter(entry => entry.kind === 'message.compaction')).toHaveLength(1)
            // The step that compacted wrote it, before the next words came: in full, and once.
            expect(tellingsAfterCompaction(history)).toEqual([true])
            last = told(await say(tree, 'after the compaction'))
            expect(last).toHaveLength(second.length + 1)
            expect(last.at(-1)).toMatchObject(whole)
            expect(tellingsAfterCompaction(await historyOf(tree, session))).toEqual([true])

            const other = await tree.startSession('another session')
            await runsEnded(tree, other, 1)
            expect(told(requests.at(-1))).toEqual([])
          },
          async tree => {
            const restarted = told(await say(tree, 'after the restart'))
            expect(restarted).toHaveLength(last.length + 1)
            expect(restarted.at(-1)).toMatchObject(whole)
            const before = snapshots(requests.at(-1)).length

            await enable(tree, false, 'off-1')
            const without = await say(tree, 'the plugin is gone')
            expect(told(without)).toEqual(restarted)
            expect(snapshots(without)).toHaveLength(before + 1)
            expect(snapshots(without).at(-1)).toContain(GONE)

            await enable(tree, true, 'on-2')
            last = told(await say(tree, 'the plugin is back'))
            expect(last).toHaveLength(restarted.length + 1)
            expect(last.at(-1)).toMatchObject(whole)
            await enable(tree, false, 'off-2')
          },
          async tree => {
            const without = await say(tree, 'gone while the server was down')
            expect(told(without)).toEqual(last)
            expect(snapshots(without).at(-1)).toContain(GONE)
            expect(snapshots(without).at(-1)).not.toContain(KEY)
          },
        ],
      )
    },
  )
})
