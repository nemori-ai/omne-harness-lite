// @module-tag slow
// What an organization brings reaches the agent for office work when its rules say so: its own workspace at once, the
// shared library by the directory it goes to. A larger library weighs nothing at the start.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { cliOk, files, plan, plannedStep, skills } from '../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../support/release-tree.ts'
import { drbOfWorkspaces, registeredProject } from '../support/workspaces.ts'

const AGENT = 'work'
/** A model that the scripted gateway can answer as. */
const MODEL = 'openai/gpt-6-luna'

function lay(root: string, written: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(written)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}

const OWN = {
  'AGENTS.md': 'TEAM RULE at the root.',
  'reports/AGENTS.md': 'TEAM RULE of reports.',
  'reports/week.md': 'Last week.',
  '.omne/skills/weekly/SKILL.md':
    '---\nname: weekly\ndescription: How this team writes its weekly.\n---\nTEAM WAY.\n',
}
/** A library of this many documents: the same words at its root, more directories below. */
function library(documents: number): Readonly<Record<string, string>> {
  const written: Record<string, string> = {
    'AGENTS.md': 'HOUSE INDEX: go to the directory of the matter first.',
    'matters/m0/AGENTS.md': 'HOUSE RULE of m0.',
  }
  for (let at = 0; at < documents; at += 1)
    written[`matters/m${String(Math.floor(at / 5))}/d${String(at)}.md`] =
      `Document ${String(at)}. `.repeat(20)
  return written
}

const told = (asked: Asked | undefined) => `${asked?.system ?? ''}\n${asked?.transcript ?? ''}`

it(
  'both levels come when their place says so, and a library of 2,000 documents starts a session with the bytes of one of 20 (WK-4)',
  { timeout: 240_000 },
  async () => {
    const requests: Asked[] = []
    const script = toolCallsByRequest(asked => {
      requests.push(asked)
      return plannedStep(asked)
    })
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'work-house-')))
    onTestFinished(() => rmSync(base, { recursive: true, force: true }))

    /** One session with a workspace of its own and a library beside it, for reading only; the requests of its one run. */
    async function ranWith(tree: ReleaseTree, documents: number): Promise<readonly Asked[]> {
      const at = join(base, String(documents))
      mkdirSync(at)
      const own = await registeredProject(tree, at, 'team')
      const house = await registeredProject(tree, at, 'house')
      lay(own.directory, OWN)
      lay(house.directory, library(documents))
      const drb = await drbOfWorkspaces(tree, [own, { ...house, readonly: true }])
      const made = ['create-session', '--definition', AGENT, '--model', MODEL, ...own.at]
      const session = String((await cliOk(tree, made)).body['session'])
      await cliOk(tree, ['select-resource', '--session', session, '--drb', drb])
      const before = requests.length
      const text = plan(
        [files('read', { path: join(own.directory, 'reports/week.md') })],
        [files('read', { path: join(house.directory, 'matters/m0/d0.md') })],
        [skills('search', { query: 'weekly' })],
        [files('write', { path: join(house.directory, 'x.md'), text: 'x', mode: 'create' })],
      )
      await cliOk(tree, ['send-input', '--session', session, '--text', text])
      await pollUntil(
        'the run to end',
        () => historyOf(tree, session),
        seen => seen.some(entry => entry.kind === 'run.terminal'),
      )
      return requests.slice(before)
    }

    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const small = await ranWith(tree, 20)
      const large = await ranWith(tree, 2_000)
      for (const run of [small, large]) {
        const seen = (words: string) => run.findIndex(asked => told(asked).includes(words))
        expect({
          team: seen('TEAM RULE at the root.'),
          index: seen('HOUSE INDEX'),
          reports: seen('TEAM RULE of reports.'),
          matter: seen('HOUSE RULE of m0.'),
          skill: seen('How this team writes its weekly.'),
        }).toEqual({ team: 0, index: 0, reports: 1, matter: 2, skill: 3 })
        expect(told(run.at(-1))).toContain('for reference only')
      }
      const start = ([first]: readonly Asked[]) => ({
        system: first?.system,
        tools: JSON.stringify(first?.tools),
      })
      expect(start(large)).toEqual(start(small))
    })
  },
)
