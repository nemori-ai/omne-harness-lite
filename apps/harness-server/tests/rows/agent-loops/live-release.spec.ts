// @module-tag slow
// Starts the release tree: an agent writes a loop that opens a live call and publishes it. The tree has no live model
// to choose, so the loop does not fit and choosing it is refused, saying what is missing (the live nodes need one).
import { describe, expect, it } from 'vitest'
import {
  planner,
  extensions,
  files,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { onReleaseTree } from '../../support/release-tree.ts'

const MODEL = 'no-such-live-model'
const LOOP = `---
name: calling
summary: Opens a live call and says how it went.
---
`
const leave = (out: string) => ({ to: 'end', set: { out } })
const GRAPH = JSON.stringify({
  start: 'take',
  vars: { out: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'open' } } },
    open: {
      kind: 'live_open',
      model: JSON.stringify(MODEL),
      instructions: '"Answer briefly."',
      exits: {
        opened: leave('"opened"'),
        failed: leave('"failed: " + answer.text'),
        blocked: leave('"blocked: " + answer.text'),
      },
    },
    end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
})

const loops = (command: string, params: Record<string, unknown> = {}): PlannedCall => ({
  tool: 'Tools',
  arguments: { command: 'execute', params: { name: 'Loops', command, arguments: params } },
})
const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })

describe('a loop that opens a live call, on the release tree (C216)', () => {
  it(
    'is refused when chosen while no live model can be chosen, saying the live model is what is missing',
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
          [write('loops/calling/LOOP.md', LOOP)],
          [write('loops/calling/loop.json', GRAPH)],
          [
            extensions('publish', {
              id: 'op-loop-calling',
              category: 'LoopDefinition',
              name: 'calling',
              dir: 'loops/calling',
            }),
          ],
          [loops('use', { name: 'calling' })],
        )
        expect(said).toContain('done OmneExtensions publish')
        expect(said).toContain(
          'Loops use did not run: the loop calling does not fit the Agent definition of this session: no live model can be chosen now.',
        )
      })
      expect(exitCode).toBe(0)
    },
  )
})
