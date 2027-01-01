// @module-tag slow
// What a person brings reaches any agent: the Skills of an attached workspace by name from the first request, and the
// rules of a workspace for everything once the person says so, also where it is not attached.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { cliOk, drbCall, files, plan, plannedStep } from '../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../support/release-tree.ts'
import { drbOfWorkspaces, registeredProject } from '../support/workspaces.ts'

const MODEL = 'openai/gpt-6-luna'
const RULES_AWAY = 'session.workspace-rules-away'
const SKILLS = 'session.workspace-skills'

function lay(root: string, written: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(written)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}
const skill = (name: string, words: string) => ({
  [`.omne/skills/${name}/SKILL.md`]: `---\nname: ${name}\ndescription: ${words}\n---\nTHE WAY.\n`,
})
const told = (asked: Asked | undefined) => `${asked?.system ?? ''}\n${asked?.transcript ?? ''}`

it(
  'an agent that is no office agent sees at once the Skills brought and the rules that hold everywhere, as they stand at each turn',
  { timeout: 240_000 },
  async () => {
    const requests: Asked[] = []
    const script = toolCallsByRequest(asked => {
      requests.push(asked)
      return plannedStep(asked)
    })
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'brought-things-')))
    onTestFinished(() => rmSync(base, { recursive: true, force: true }))

    await onReleaseTree({ script, permission: 'bypass-permissions' }, async (tree: ReleaseTree) => {
      const own = await registeredProject(tree, base, 'team')
      const house = await registeredProject(tree, base, 'house')
      lay(own.directory, { 'AGENTS.md': 'TEAM RULE.', ...skill('weekly', 'TEAM WEEKLY WAY.') })
      lay(house.directory, {
        'AGENTS.md': 'HOUSE RULE.',
        ...Object.assign(
          {},
          ...Array.from({ length: 40 }, (_, at) =>
            skill(`way-${String(at)}`, `Way ${String(at)}.`),
          ),
        ),
      })
      const begin = async (at: readonly string[]) => {
        const made = ['create-session', '--definition', 'general-purpose', '--model', MODEL, ...at]
        return String((await cliOk(tree, made)).body['session'])
      }
      /** The requests of one turn; a directory to read makes it two steps. */
      const turn = async (session: string, reads: string): Promise<readonly Asked[]> => {
        const before = requests.length
        const ended = (await historyOf(tree, session)).filter(
          ({ kind }) => kind === 'run.terminal',
        ).length
        const text = plan([files('read', { path: join(reads, 'README.md') })])
        await cliOk(tree, ['send-input', '--session', session, '--text', text])
        await pollUntil(
          'the turn to end',
          () => historyOf(tree, session),
          seen => seen.filter(({ kind }) => kind === 'run.terminal').length > ended,
        )
        return requests.slice(before)
      }
      const rules = (reach: string) => cliOk(tree, ['workspace', 'rules', house.workspace, reach])

      // Nobody said anything: its Skills are told, its rules are its own.
      const alone = await begin(own.at)
      const [plain] = await turn(alone, own.directory)
      expect(told(plain)).toContain('TEAM WEEKLY WAY.')
      expect(told(plain)).not.toContain(RULES_AWAY)

      // Said once, it holds in a session that has not got it, from the next step.
      await rules('everywhere')
      const [away] = await turn(alone, own.directory)
      expect(told(away)).toContain(RULES_AWAY)
      expect(told(away)).toContain(house.directory)
      expect(told(away)).not.toContain('HOUSE RULE.')

      // The member it is given is one the DRB tool takes: added as it is written, the rules are there at the next step.
      const ref = {
        kind: 'workspace',
        identity: house.workspace,
        scope: { instance: house.instance, readonly: true },
      }
      const member = { ref, role: { name: 'house', purpose: 'rules that hold for all work' } }
      expect(told(away).replaceAll('\\', '')).toContain(`"identity":"${house.workspace}"`)
      const before = requests.length
      const text = plan([drbCall('adjust', { add: [member] })])
      await cliOk(tree, ['send-input', '--session', alone, '--text', text])
      await pollUntil(
        'the rules to be there',
        async () => requests.slice(before),
        seen => seen.some(asked => told(asked).includes('HOUSE RULE.')),
      )

      // Attached beside the other, its rules hold everywhere and nothing is away; of its 40 Skills the told ones stay few.
      const drb = await drbOfWorkspaces(tree, [own, { ...house, readonly: true }])
      const both = await begin(own.at)
      await cliOk(tree, ['select-resource', '--session', both, '--drb', drb])
      const [beside] = await turn(both, own.directory)
      expect(told(beside)).toContain('HOUSE RULE.')
      expect(told(beside)).toMatch(/the stricter one holds/u)
      expect(told(beside)).not.toContain(RULES_AWAY)
      const listed = told(beside).slice(told(beside).indexOf(SKILLS))
      expect(listed.indexOf('TEAM WEEKLY WAY.')).toBeGreaterThan(0)
      expect(listed.indexOf('TEAM WEEKLY WAY.')).toBeLessThan(listed.indexOf('Way 0.'))
      expect(told(beside)).toMatch(/more\W+find[^}]*skills\W+11\b/u)

      // Taken back, and taken away: told at the next turn, and never to a session without a workspace that brings any.
      await rules('own-files')
      const back = await turn(both, own.directory)
      expect(told(back[0])).toMatch(/whatever another one says of that/u)
      const bare = await begin([])
      const [nothing] = await turn(bare, own.directory)
      expect(told(nothing)).not.toContain(SKILLS)
      expect(told(nothing)).not.toContain(RULES_AWAY)
    })
  },
)
