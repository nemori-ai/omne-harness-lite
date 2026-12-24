// @module-tag slow
// Starts the release tree: an agent writes a loop, publishes it and selects it with the Loops tool; the next run is the loop's.
import { OFFICIAL_LOOPS } from '@omne-harness/agent'
import { straightLoop } from '@omne-harness/agent-contract/testing'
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
import { onReleaseTree, textsOf } from '../../support/release-tree.ts'
import { settled } from '../dispatch/release-support.ts'

const LOOP = `---
name: terse
summary: Answers every run with one fixed line and asks no model.
---
`
const GRAPH = JSON.stringify(straightLoop(['take'], { finish: 'the terse loop took it' }))

// Loops is not resident in the coding definition: the agent reaches it through Tools.
const loops = (command: string, params: Record<string, unknown> = {}): PlannedCall => ({
  tool: 'Tools',
  arguments: { command: 'execute', params: { name: 'Loops', command, arguments: params } },
})
const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })

describe('the Loops tool on the release tree', () => {
  it(
    'an agent writes a loop and selects it: this run keeps its loop, the next run is the new one; a name it does not hold is refused',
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
          [write('loops/terse/LOOP.md', LOOP)],
          [write('loops/terse/loop.json', GRAPH)],
          [
            extensions('publish', {
              id: 'op-loop-terse',
              category: 'LoopDefinition',
              name: 'terse',
              dir: 'loops/terse',
            }),
          ],
          [loops('list')],
          [loops('use', { name: 'nope' })],
          [loops('use', { name: 'terse' })],
          [loops('current')],
        )
        expect(said).toContain('done OmneExtensions publish')
        expect(said).toContain(
          `done Loops list loops=3\n${JSON.stringify(
            OFFICIAL_LOOPS.map(({ name, version, definition }) => ({
              name,
              summary: definition.summary,
              version,
            })),
          ).slice(
            0,
            -1,
          )},{"name":"terse","summary":"Answers every run with one fixed line and asks no model."`,
        )
        expect(said).toContain(
          'name: there is no such loop for this user; Loops list gives them; you gave "nope".',
        )
        expect(said).toContain('done Loops use loop=terse changed=true')
        expect(said).toContain('done Loops current loop=terse')

        // The selection is the session's, as a person's would be.
        const target = { tenant: tenantOf(savedTenant(tree.home)), session }
        expect(await tree.clients.session['read-loop-selection'](target)).toMatchObject({
          outcome: 'succeeded',
          body: { loop: 'terse' },
        })
        // The run that selected it went on with the loop it started with: the model spoke last.
        const first = await settled(tree, session)
        const firstReply = first.entries.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(firstReply?.payload)).not.toContain('the terse loop took it')

        const sent = await tree.cli(['send-input', '--session', session, '--text', 'hello'])
        expect(sent.status, sent.stderr).toBe(0)
        const next = await settled(tree, session, 2)
        const ends = next.entries.filter(entry => entry.kind === 'run.terminal')
        expect(JSON.stringify(ends.at(-1)?.payload)).toContain('"completed"')
        const reply = next.entries.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual(['the terse loop took it'])
      })
      expect(exitCode).toBe(0)
    },
  )
})
