// @module-tag slow
// Starts the release tree: a session runs a loop whose select_loop node selects another loop, then a loop whose
// node clears the selection; each reads what Loops did from its data, and the session's selection follows (C107).
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import {
  planner,
  extensions,
  files,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, textsOf, type ReleaseTree } from '../../support/release-tree.ts'
import { settled } from '../dispatch/release-support.ts'

const front = (name: string, summary: string) => `---\nname: ${name}\nsummary: ${summary}\n---\n`
const leave = (out: string) => ({ to: 'end', set: { out } })
const finish = { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } }
const TERSE = JSON.stringify({
  start: 'take',
  vars: { out: 'the terse loop took it' },
  nodes: { take: { kind: 'take', exits: { taken: { to: 'end' } } }, end: finish },
})
const selecting = (loop: string) =>
  JSON.stringify({
    start: 'take',
    vars: { out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'pick' } } },
      pick: {
        kind: 'select_loop',
        loop,
        exits: {
          selected: leave('"selected: " + answer.data.outcome'),
          refused: leave('"refused: " + answer.text'),
          blocked: leave('"blocked: " + answer.text'),
          unavailable: leave('"unavailable: " + answer.text'),
          unknown: leave('"unknown: " + answer.text'),
        },
      },
      end: finish,
    },
  })

const loops = (command: string, params: Record<string, unknown> = {}): PlannedCall => ({
  tool: 'Tools',
  arguments: { command: 'execute', params: { name: 'Loops', command, arguments: params } },
})
const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })
const publish = (name: string) =>
  extensions('publish', {
    id: `op-loop-${name}`,
    category: 'LoopDefinition',
    name,
    dir: `loops/${name}`,
  })

async function created(tree: ReleaseTree): Promise<string> {
  const made = await tree.cli(['create-session', '--definition', 'coding'])
  expect(made.status, made.stderr).toBe(0)
  return String((JSON.parse(made.stdout) as { body: { session: string } }).body.session)
}

async function lastReply(tree: ReleaseTree, session: string, runs: number) {
  const sent = await tree.cli(['send-input', '--session', session, '--text', 'go'])
  expect(sent.status, sent.stderr).toBe(0)
  const entries = (await settled(tree, session, runs)).entries
  const ends = entries.filter(entry => entry.kind === 'run.terminal')
  expect(JSON.stringify(ends.at(-1)?.payload)).toContain('"completed"')
  return textsOf(entries.filter(entry => entry.kind === 'message.assistant').at(-1)?.payload)
}

describe('the select_loop node on the release tree (C107)', () => {
  it(
    'selects the loop it names for the next runs, and a node that names null clears the selection',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const options = { script: plannedFollowing, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        const selection = async (session: string) =>
          (
            (await tree.clients.session['read-loop-selection']({ tenant, session })) as {
              body: { loop: string | null }
            }
          ).body.loop
        const session = await created(tree)
        const said = await planner(tree)(
          session,
          [write('loops/terse/LOOP.md', front('terse', 'Answers with one fixed line.'))],
          [write('loops/terse/loop.json', TERSE)],
          [
            write(
              'loops/switching/LOOP.md',
              front('switching', 'Selects terse for the next runs.'),
            ),
          ],
          [write('loops/switching/loop.json', selecting('"terse"'))],
          [write('loops/clearing/LOOP.md', front('clearing', 'Clears the selection.'))],
          [write('loops/clearing/loop.json', selecting('null'))],
          [publish('terse')],
          [publish('switching')],
          [publish('clearing')],
          [loops('use', { name: 'switching' })],
        )
        expect(said).toContain('done Loops use loop=switching changed=true')

        expect(await lastReply(tree, session, 2)).toEqual(['selected: selected'])
        expect(await selection(session)).toBe('terse')
        // The selection is for the next runs: the run after it is terse's.
        expect(await lastReply(tree, session, 3)).toEqual(['the terse loop took it'])

        const other = await created(tree)
        const used = await planner(tree)(other, [loops('use', { name: 'clearing' })])
        expect(used).toContain('done Loops use loop=clearing changed=true')
        expect(await selection(other)).toBe('clearing')
        expect(await lastReply(tree, other, 2)).toEqual(['selected: cleared'])
        expect(await selection(other)).toBeNull()
      })
      expect(exitCode).toBe(0)
    },
  )
})
