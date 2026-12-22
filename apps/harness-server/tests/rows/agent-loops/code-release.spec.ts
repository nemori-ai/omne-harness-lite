// @module-tag slow
// Starts the release tree: an agent writes a loop with a code node, publishes it and selects it; the next run replies with what the program returned.
import { describe, expect, it } from 'vitest'
import {
  planner,
  extensions,
  files,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { onReleaseTree, textsOf } from '../../support/release-tree.ts'
import { settled } from '../dispatch/release-support.ts'

const LOOP = `---
name: doubling
summary: Doubles a number with a program written in the graph, and asks no model.
---
`
// The reply is the value the program returned, taken as a value: no node reads the text of the tool.
const leave = (out: string) => ({ to: 'end', set: { out } })
const GRAPH = JSON.stringify({
  start: 'take',
  vars: { out: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'run' } } },
    run: {
      kind: 'code',
      program: 'return { said: "the answer is " + String(input.n * 2) }',
      input: '{"n": 20 + 1}',
      exits: {
        result: leave('answer.data.said'),
        failed: leave('"failed: " + answer.text'),
        blocked: leave('"blocked: " + answer.text'),
      },
    },
    end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
})

// Loops is not resident in the coding definition: the agent reaches it through Tools.
const loops = (command: string, params: Record<string, unknown> = {}): PlannedCall => ({
  tool: 'Tools',
  arguments: { command: 'execute', params: { name: 'Loops', command, arguments: params } },
})
const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })

describe('a loop with a code node on the release tree (C206)', () => {
  it(
    'runs the program the graph writes through the tool Code, and its nodes read the value it returned',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const options = { script: plannedFollowing, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const said = await planner(tree)(
          session,
          [write('loops/doubling/LOOP.md', LOOP)],
          [write('loops/doubling/loop.json', GRAPH)],
          [
            extensions('publish', {
              id: 'op-loop-doubling',
              category: 'LoopDefinition',
              name: 'doubling',
              dir: 'loops/doubling',
            }),
          ],
          [loops('use', { name: 'doubling' })],
        )
        expect(said).toContain('done OmneExtensions publish')
        expect(said).toContain('done Loops use loop=doubling changed=true')

        const sent = await tree.cli(['send-input', '--session', session, '--text', 'double it'])
        expect(sent.status, sent.stderr).toBe(0)
        const next = await settled(tree, session, 2)
        const ends = next.entries.filter(entry => entry.kind === 'run.terminal')
        expect(JSON.stringify(ends.at(-1)?.payload)).toContain('"completed"')
        const reply = next.entries.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual(['the answer is 42'])
      })
      expect(exitCode).toBe(0)
    },
  )
})
