// @module-tag slow
// The official agents on the release tree where no person picks a definition: work the system starts, an official layer
// that grows under an open session, and what their Plugin holds on the registry.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { defineRow } from '../../src/row.ts'
import { bringOfficialSkills } from '../../src/rows/skills/official-skills.ts'
import { bodyOf, savedTenant } from '../r9/support.ts'
import { extensions } from '../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type AddedRow,
  type ReleaseTree,
} from '../support/release-tree.ts'
import { testAgents } from '../support/test-agents.ts'
import { inWorkspace } from '../self-extension/support.ts'

const SONNET = 'anthropic/claude-sonnet-5.6'

function listening() {
  const requests: Asked[] = []
  const script = toolCallsByRequest(asked => {
    requests.push(asked)
    return []
  })
  return { requests, script }
}

const everyMinute = (session: object) => ({
  label: 'every minute',
  recurrence: { kind: 'cron', expression: '* * * * *', begin: '2027-01-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit: 1, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
  purpose: {
    kind: 'execution',
    work: {
      kind: 'agent',
      instruction: {
        purpose: 'write a note',
        criteria: [{ statement: 'note.md is there', evidence: { kind: 'file', path: 'note.md' } }],
      },
      session: { mode: 'new', ...session },
    },
    scope: { kind: 'fleet' },
    catchUp: { kind: 'none' },
    overlap: 'skip',
    misfire: null,
  },
})

function fastTime() {
  const time = simulatedTime({ wall: Date.parse('2027-03-01T00:00:10.000Z') })
  time.run({ speed: 30 })
  return { source: time.source, protocol: 'simulated-clock' } as const
}

const definitionsOf = async (tree: ReleaseTree): Promise<readonly string[]> => {
  const listed = await tree.cli(['list-sessions', '--limit', '20'])
  const { sessions } = bodyOf(listed) as { sessions: readonly { definition?: string }[] }
  return sessions.map(each => String(each.definition))
}

/** A row that brings one more official skill when it is told to, not before. */
function laterSkill(name: string, description: string) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'later-skill-')))
  mkdirSync(directory, { recursive: true })
  writeFileSync(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\nDo it.\n`,
  )
  let scope: Context | undefined
  const row: AddedRow = {
    id: 'later-skill',
    plugin: 'laterSkill',
    config: {},
    definition: defineRow({
      row: 'later-skill',
      implementation: 'contract-double',
      manifest: { provides: [], injects: [], sameProviderGroup: null },
      lifecycle: { kind: 'none' },
      plugin: { name: 'later-skill', apply: (ctx: Context) => void (scope = ctx) },
    }),
  }
  const bring = () => bringOfficialSkills(scope!, 'later-skill-brought', [{ name, directory }])
  return { row, bring }
}

describe('the official agents where no person picks one, on the release tree', () => {
  it(
    'a schedule starts its session with a definition that is only handed work, and with the default of the deployment when it names none (C7, C9)',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script } = listening()
      const hand = { type: 'non-master', defaultModel: { name: SONNET } }
      const exit = await onReleaseTree(
        {
          script,
          permission: 'bypass-permissions',
          collaboration: 'auto-drive',
          time: fastTime(),
          addedRows: [testAgents({ hand })],
          rowConfig: { schedule: { dispatch: { intervalMs: 5_000, gapMs: 600_000 } } },
        },
        async tree => {
          const create = async (id: string, session: object) => {
            const file = join(dirname(tree.home), `${id}.json`)
            writeFileSync(file, JSON.stringify(everyMinute(session)))
            const made = await tree.cli([
              'schedule',
              'create',
              '--definition-file',
              file,
              '--create-id',
              id,
            ])
            expect(made.result?.['outcome'], made.stdout + made.stderr).toBe('succeeded')
          }
          await create('by-hand', { agentDefinitionRef: 'hand' })
          await create('by-default', {})
          const seen = await pollUntil(
            'both Jobs to have a session',
            () => definitionsOf(tree),
            names => names.length >= 2,
          )
          expect(seen.toSorted()).toEqual(['general-purpose', 'hand'])
        },
      )
      expect(exit).toBe(0)
    },
  )

  it(
    'one more official skill is at hand in the next run of a session of general-purpose that is open already (C10)',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const { requests, script } = listening()
      const later = laterSkill('later-on', 'Does what came later. MARK-LATER')
      const exit = await onReleaseTree({ script, addedRows: [later.row] }, async tree => {
        const session = await tree.startSession('first')
        const ended = (count: number) =>
          pollUntil(
            `run ${String(count)} to end`,
            () => historyOf(tree, session),
            entries => entries.filter(entry => entry.kind === 'run.terminal').length >= count,
          )
        await ended(1)
        expect(requests.some(asked => asked.carries('MARK-LATER'))).toBe(false)
        await later.bring()
        const before = requests.length
        const at = ['--session', session, '--tenant', savedTenant(tree.home)]
        expect((await tree.cli(['send-input', ...at, '--text', 'second'])).status).toBe(0)
        await ended(2)
        expect(requests.slice(before).some(asked => asked.carries('MARK-LATER'))).toBe(true)
      })
      expect(exit).toBe(0)
    },
  )

  it(
    'their Plugin holds on the registry what its manifest lists and no more, and OmneExtensions shows it as official (C15)',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      await inWorkspace(async (ask, tree) => {
        const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
        const held = registry.placed
          .filter(placed => placed.instance.fiber.startsWith('official-agents'))
          .map(({ point, key }) => `${point}/${key}`)
        expect(held.toSorted()).toEqual([
          'agent.definitions/coding',
          'agent.definitions/general-purpose',
          'plugin.plugins/official-agents',
        ])
        const said = await ask([extensions('list', { category: 'plugin' })])
        expect(said).toMatch(/official-agents .* enabled +installed with the deployment/u)
        const kept = await ask([
          extensions('disable', { id: 'op-1', category: 'plugin', name: 'official-agents' }),
        ])
        expect(kept).toContain('did not run')
      })
    },
  )

  it(
    'a default effort its model does not take leaves the session made, and the first message is told what is wrong with it (C9)',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const { requests, script } = listening()
      const eager = { defaultModel: { name: 'z-ai/glm-5.3', reasoningEffort: 'medium' } }
      await onReleaseTree({ script, addedRows: [testAgents({ eager })] }, async tree => {
        const made = await tree.cli(['create-session', '--definition', 'eager'])
        expect(made.status, made.stdout + made.stderr).toBe(0)
        const session = String(bodyOf(made)['session'])
        const sent = await tree.cli(['send-input', '--session', session, '--text', 'hi'])
        expect(sent.status, sent.stderr).toBe(0)
        const entries = await pollUntil(
          'the run to end',
          () => historyOf(tree, session),
          seen => seen.some(entry => entry.kind === 'run.terminal'),
        )
        expect(JSON.stringify(entries)).toContain('field reasoningEffort: unsupported-effort')
        expect(requests).toEqual([])
      })
    },
  )
})
