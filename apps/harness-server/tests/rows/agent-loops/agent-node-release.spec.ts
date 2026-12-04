// @module-tag slow
// Starts the release tree: an agent writes two loops and publishes them; its session takes the one whose agent
// node dispatches the work to another agent naming the other loop. The child runs that loop unattended and its
// last reply is the report; the parent's node reads it from the value of the call and replies with it.
import { describe, expect, it } from 'vitest'
import {
  askerIn,
  extensions,
  files,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-calls.ts'
import { onReleaseTree, textsOf } from '../../support/release-tree.ts'
import { registryAs, settled } from '../dispatch/release-support.ts'

const front = (name: string, summary: string) => `---\nname: ${name}\nsummary: ${summary}\n---\n`
const leave = (out: string) => ({ to: 'end', set: { out } })
const finish = { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } }
const CHILD = JSON.stringify({
  start: 'take',
  vars: { out: 'the child read the work and says done' },
  nodes: { take: { kind: 'take', exits: { taken: { to: 'end' } } }, end: finish },
})
const PARENT = JSON.stringify({
  start: 'take',
  vars: { out: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'ask' } } },
    ask: {
      kind: 'agent',
      agent: '"coding"',
      instruction: '"read the work and say done"',
      loop: '"reporting"',
      exits: {
        report: leave('"the report: " + answer.data.report'),
        failed: leave('"failed: " + answer.text'),
        withdrawn: leave('"withdrawn"'),
        blocked: leave('"blocked: " + answer.text'),
      },
    },
    end: finish,
  },
})

const loops = (command: string, params: Record<string, unknown> = {}): PlannedCall => ({
  tool: 'Tools',
  command: 'execute',
  params: { name: 'Loops', command, arguments: params },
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

describe('an agent node on the release tree (C208)', () => {
  it(
    'dispatches the work to another agent that runs the loop the node names, unattended, and reads its report',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const options = { script: plannedFollowing, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const parent = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const said = await askerIn(tree)(
          parent,
          [
            write(
              'loops/reporting/LOOP.md',
              front('reporting', 'Says done to whatever it is given.'),
            ),
          ],
          [write('loops/reporting/loop.json', CHILD)],
          [
            write(
              'loops/delegating/LOOP.md',
              front('delegating', 'Hands the work to another agent.'),
            ),
          ],
          [write('loops/delegating/loop.json', PARENT)],
          [publish('reporting')],
          [publish('delegating')],
          [loops('use', { name: 'delegating' })],
        )
        expect(said).toContain('done Loops use loop=delegating changed=true')

        const sent = await tree.cli(['send-input', '--session', parent, '--text', 'hand it on'])
        expect(sent.status, sent.stderr).toBe(0)
        const runs = (await settled(tree, parent, 2)).entries
        const ends = runs.filter(entry => entry.kind === 'run.terminal')
        expect(JSON.stringify(ends.at(-1)?.payload)).toContain('"completed"')
        const reply = runs.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual([
          'the report: the child read the work and says done',
        ])

        const [dispatch] = await (await registryAs(tree, parent)).made()
        if (dispatch === undefined) throw new Error('no dispatch')
        expect(dispatch).toMatchObject({
          mode: 'delegate',
          agent: 'coding',
          loop: { name: 'reporting' },
        })
        const listed = await tree.cli(['list-sessions', '--parent', parent])
        expect(listed.status, listed.stderr).toBe(0)
        const rows = (
          JSON.parse(listed.stdout) as { body: { sessions: Record<string, unknown>[] } }
        ).body.sessions
        expect(rows).toMatchObject([
          { session: dispatch.session, relation: 'child', attendance: 'unattended' },
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})
