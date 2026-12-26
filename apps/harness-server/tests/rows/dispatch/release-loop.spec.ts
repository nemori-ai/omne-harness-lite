// @module-tag slow
// Starts the release tree: an agent dispatches work and names the loop the new session runs on.
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { describe, expect, it } from 'vitest'
import { releaseProviders } from '../../../src/assets/model-providers.ts'
import { savedTenant } from '../../r9/support.ts'
import { setModelSwitches } from '../../support/model-switches.ts'
import {
  planner,
  extensions,
  files,
  plan,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import { testAgents } from '../../support/test-agents.ts'
import { outcomesOf, registryAs, settledWhen } from './release-support.ts'

const OPTIONS = {
  script: plannedFollowing,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const

const TERSE = 'the terse loop took it'
const LOOPS = {
  terse: {
    summary: 'Answers every run with one fixed line and asks no model.',
    graph: straightLoop(['take'], { finish: TERSE }),
  },
  reads: {
    summary: 'Reads one file before it ends.',
    graph: straightLoop(
      ['take', ['tool', 'Files', { command: 'read', params: { path: 'README.md' } }]],
      { finish: 'read' },
    ),
  },
  paints: {
    summary: 'Makes one picture and ends.',
    graph: {
      start: 'paint',
      vars: {},
      nodes: {
        paint: {
          kind: 'generate',
          model: "'g-1'",
          parameters: "{'prompt': 'a cat'}",
          exits: { made: { to: 'end' }, failed: { to: 'end' }, blocked: { to: 'end' } },
        },
        end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } },
      },
    },
  },
} as const

const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })

/** The steps by which an agent writes one loop definition and publishes it. */
const published = (name: keyof typeof LOOPS): readonly (readonly PlannedCall[])[] => [
  [write(`loops/${name}/LOOP.md`, `---\nname: ${name}\nsummary: ${LOOPS[name].summary}\n---\n`)],
  [write(`loops/${name}/loop.json`, JSON.stringify(LOOPS[name].graph))],
  [
    extensions('publish', {
      id: `op-loop-${name}`,
      category: 'LoopDefinition',
      name,
      dir: `loops/${name}`,
    }),
  ],
]

const delegate = (loop: string): PlannedCall => ({
  tool: 'Agents',
  arguments: {
    command: 'dispatch',
    intent: `dispatch on ${loop}`,
    params: { mode: 'delegate', agent: 'toolless', instruction: 'Do the work.', loop },
  },
})

describe('a dispatch that names a loop, on the release tree', () => {
  it(
    'the new session runs on the named loop and its report comes back; a loop that does not fit the target definition, or asks for a model kind none of which is on now, is refused and leaves no dispatch and no session (DP-13, AG-53)',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const exitCode = await onReleaseTree(
        { ...OPTIONS, addedRows: [testAgents({ toolless: {} })] },
        async tree => {
          const created = await tree.cli([
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          ])
          expect(created.status, created.stderr).toBe(0)
          const parent = String(
            (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
          )
          const said = await planner(tree)(
            parent,
            ...published('terse'),
            ...published('reads'),
            ...published('paints'),
          )
          expect(said.split('done OmneExtensions publish')).toHaveLength(4)
          const sessions = async () => {
            const listed = await tree.cli(['list-sessions'])
            expect(listed.status, listed.stderr).toBe(0)
            return (JSON.parse(listed.stdout) as { body: { sessions: unknown[] } }).body.sessions
          }
          const before = (await sessions()).length

          // The definition `toolless` references no tool: a loop with a tool node does not fit it.
          const unfit = await tree.cli([
            'send-input',
            '--session',
            parent,
            '--text',
            plan([delegate('reads')]),
          ])
          expect(unfit.status, unfit.stderr).toBe(0)
          expect(await outcomesOf(tree, parent, 1)).toContain(
            'loop: it does not fit that agent definition: the definition references no tool named Files; name another, or leave it out',
          )
          const registry = await registryAs(tree, parent)
          expect(await registry.made()).toEqual([])
          expect(await sessions()).toHaveLength(before)

          // The tenant turns off each generation model the release starts on: a loop that generates does not fit now (AG-53).
          for (const { body } of releaseProviders()) {
            const on = body.models.filter(model => model.kind === 'generation' && model.enabled)
            if (on.length > 0)
              await setModelSwitches(
                tree,
                Object.fromEntries(on.map(({ model }) => [model, false])),
                'generation',
                body.name,
              )
          }
          const ungiven = await tree.cli([
            'send-input',
            '--session',
            parent,
            '--text',
            plan([delegate('paints')]),
          ])
          expect(ungiven.status, ungiven.stderr).toBe(0)
          expect(await outcomesOf(tree, parent, 2)).toContain(
            'loop: it does not fit that agent definition: no generation model can be chosen now; name another, or leave it out',
          )
          expect(await registry.made()).toEqual([])
          expect(await sessions()).toHaveLength(before)

          const fits = await tree.cli([
            'send-input',
            '--session',
            parent,
            '--text',
            plan([delegate('terse')]),
          ])
          expect(fits.status, fits.stderr).toBe(0)
          const { outcomes } = await settledWhen(tree, parent, 'the report', seen =>
            seen.outcomes.includes(TERSE),
          )
          // The loop asks no model: only the loop itself could have said this line.
          expect(outcomes).toContain(`"report":"${TERSE}"`)
          const made = await registry.made()
          expect(made).toHaveLength(1)
          expect(made[0]).toMatchObject({
            state: 'reported',
            agent: 'toolless',
            loop: { name: 'terse', basis: { owner: 'agent-loops', record: 'terse' } },
          })
          const child = made[0]?.session
          if (child === undefined) throw new Error('no dispatched session')
          const target = { tenant: tenantOf(savedTenant(tree.home)), session: child }
          expect(await tree.clients.session['read-loop-selection'](target)).toMatchObject({
            outcome: 'succeeded',
            body: { loop: 'terse', selected: 'named' },
          })
          expect(await sessions()).toHaveLength(before + 1)
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
