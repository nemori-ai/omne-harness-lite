// @module-tag slow
// The examples of the skill work-setup, taken from where the release brings them and used as they are: the library is
// registered and attached for reading only, and the Plugin is published. Both reach a session (WK-5).
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { cliOk, files, plan, plannedStep, skills } from '../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
} from '../support/release-tree.ts'
import { drbOfWorkspaces, registeredProject } from '../support/workspaces.ts'

const SKILL = 'work-setup'
const examples = fileURLToPath(
  new URL(
    `../../../../packages/official-plugins/work-plugin/skills/${SKILL}/examples`,
    import.meta.url,
  ),
)
const example = (path: string) => readFileSync(join(examples, path), 'utf8')
/** A model that the scripted gateway can answer as. */
const MODEL = 'openai/gpt-6-luna'
const told = (asked: Asked | undefined) => `${asked?.system ?? ''}\n${asked?.transcript ?? ''}`

it(
  'the library of the example is attached for reading only and brings its rules where they are due, and its Plugin tells every session where they are',
  { timeout: 240_000 },
  async () => {
    const requests: Asked[] = []
    const script = toolCallsByRequest(asked => {
      requests.push(asked)
      return plannedStep(asked)
    })
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'work-setup-')))
    onTestFinished(() => rmSync(base, { recursive: true, force: true }))
    const manifest = JSON.parse(example('plugin/plugin.json')) as {
      name: string
      server: { members: readonly { data?: { says?: string } }[] }
    }
    const says = manifest.server.members[0]?.data?.says ?? ''
    expect(says).not.toBe('')

    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const ran = async (session: string, text: string) => {
        const before = requests.length
        await cliOk(tree, ['send-input', '--session', session, '--text', text])
        const history = await pollUntil(
          'the run to end',
          () => historyOf(tree, session),
          seen => seen.some(entry => entry.kind === 'run.terminal'),
        )
        return { asked: requests.slice(before), results: toolResults(history) }
      }
      const sessionOf = async (definition: string, at: readonly string[] = []) => {
        const made = ['create-session', '--definition', definition, '--model', MODEL, ...at]
        return String((await cliOk(tree, made)).body['session'])
      }

      const early = await ran(await sessionOf('general-purpose'), 'hello')
      expect(told(early.asked.at(-1))).not.toContain(says)

      const directory = ['--dir', join(examples, 'plugin')]
      await cliOk(tree, ['asset', 'create', `plugin:${manifest.name}`, ...directory])

      const own = await registeredProject(tree, base, 'own')
      const house = await registeredProject(tree, base, 'house')
      cpSync(join(examples, 'library'), house.directory, { recursive: true })
      const drb = await drbOfWorkspaces(tree, [own, { ...house, readonly: true }])
      const session = await sessionOf('work', own.at)
      await cliOk(tree, ['select-resource', '--session', session, '--drb', drb])
      const { asked, results } = await ran(
        session,
        plan(
          [files('read', { path: join(house.directory, 'expenses/form.md') })],
          [files('write', { path: join(house.directory, 'x.md'), text: 'x', mode: 'create' })],
          [skills('read', { skill: SKILL })],
          [skills('read_file', { skill: SKILL, path: 'examples/library/quotes/AGENTS.md' })],
          [skills('read', { skill: 'quote-check' })],
        ),
      )
      // A request may carry the lines of a file apart: each of them has to be there.
      const seen = (words: string) =>
        asked.findIndex(each => words.split('\n').every(line => told(each).includes(line.trim())))
      expect({
        everySession: seen(says),
        index: seen(example('library/AGENTS.md').trim()),
        matter: seen(example('library/expenses/AGENTS.md').trim()),
      }).toEqual({ everySession: 0, index: 0, matter: 1 })
      expect(told(asked.at(-1))).toContain('for reference only')
      expect(results[2]).toContain('# Bringing in how things are done here')
      expect(results[3]).toContain(example('library/quotes/AGENTS.md').trim())
      expect(results[4]).toContain('source=tenant')

      // Every session of the tenant reads it, whatever the agent.
      const other = await ran(await sessionOf('general-purpose'), 'hello')
      expect(told(other.asked[0])).toContain(says)
    })
  },
)
