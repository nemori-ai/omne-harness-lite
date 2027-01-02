// @module-tag slow
// What a workspace brings is there from the step after it is attached: told, found and used; and gone from the step after it is taken away.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import { COUNT_PY, WORDCOUNT } from '../self-extension/support.ts'
import {
  agents,
  cliOk,
  drbCall,
  files,
  plan,
  plannedFollowing,
  skills,
  tools,
  type PlannedCall,
} from '../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  type ReleaseTree,
} from '../support/release-tree.ts'
import { registeredProject } from '../support/workspaces.ts'
import { answerCard, pendingCard } from './authorization/release-flow-support.ts'

const skillText = (name: string, word: string) =>
  `---\nname: ${name}\ndescription: SKILL ${word}.\n---\nTHE WAY ${word}.\n`

/** One Skill, one tool and one Agent definition, each with a word of its workspace in what it is for. */
function brings(name: string): Readonly<Record<string, string>> {
  const word = name.toUpperCase()
  const tool = { ...WORDCOUNT, name: `${name}-count`, summary: `TOOL ${word}. Count words.` }
  return {
    [`.omne/skills/${name}-way/SKILL.md`]: skillText(`${name}-way`, word),
    [`.omne/tools/${name}-count/tool.json`]: JSON.stringify(tool),
    [`.omne/tools/${name}-count/count.py`]: COUNT_PY,
    [`.omne/agents/${name}-hand/AGENT.md`]: `---\nname: ${name}-hand\nsummary: AGENT ${word}.\nreferences:\n  - { category: tool, name: Files, resident: true }\n---\nYou read files.\n`,
  }
}
function lay(root: string, written: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(written)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}

/** What the system tells in the request, without what the tools answered. */
function told(asked: Asked): string {
  const whole = `${asked.system ?? ''}\n${asked.transcript}`
  return asked.by('tool').reduce((text, { text: said }) => text.replace(said, ''), whole)
}
const KINDS = ['SKILL', 'TOOL', 'AGENT'] as const
const answers = (asked: Asked | undefined): string =>
  (asked?.by('tool') ?? []).map(({ text }) => text).join('\n')

const find = (word: string): readonly PlannedCall[] => [
  skills('search', { query: word }),
  tools('search', { query: `${word} count words`, after: null, limit: 10 }),
  agents('targets', {}),
]
const count = (name: string, text: string) =>
  tools('execute', { name: `${name}-count`, command: null, arguments: { text } })

it(
  'a workspace attached in the middle of a run is told, found and used from the next step, what stood stays as it was read, and one taken away is gone',
  { timeout: 240_000 },
  async () => {
    const requests: Asked[] = []
    // A file of the workspace the run began with changes while the other one is attached.
    let changes: (() => void) | undefined
    const script: GatewayScript = request => {
      requests.push(request.asked)
      if (requests.length === 4) changes?.()
      return plannedFollowing(request)
    }
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'workspace-brings-')))
    onTestFinished(() => rmSync(base, { recursive: true, force: true }))

    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const own = await registeredProject(tree, base, 'own')
      const lib = await registeredProject(tree, base, 'lib')
      lay(own.directory, brings('own'))
      lay(lib.directory, brings('lib'))
      const create = ['create-session', '--definition', 'general-purpose']
      const made = await cliOk(tree, [...create, '--model', 'openai/gpt-6-luna', ...own.at])
      const session = String(made.body['session'])
      const turn = async (...steps: readonly (readonly PlannedCall[])[]) => {
        const before = requests.length
        const ends = async () =>
          (await historyOf(tree, session)).filter(({ kind }) => kind === 'run.terminal').length
        const ended = await ends()
        await cliOk(tree, ['send-input', '--session', session, '--text', plan(...steps)])
        await pollUntil('the turn to end', ends, now => now > ended)
        return requests.slice(before)
      }

      const ref = {
        kind: 'workspace',
        identity: lib.workspace,
        scope: { instance: lib.instance, readonly: true },
      }
      changes = () => writeFileSync(ownSkill, skillText('own-way', 'OWN-CHANGED'))
      const member = { ref, role: { name: 'lib', purpose: 'the way we work' } }
      const ownSkill = join(own.directory, '.omne/skills/own-way/SKILL.md')
      const noted = { path: 'NOTE.md', text: 'x', mode: 'create' }
      const seen = await turn(
        find('own'),
        [files('write', noted), drbCall('adjust', { add: [member] })],
        find('lib'),
        [skills('read', { skill: 'lib-way' }), skills('read', { skill: 'own-way' })],
        [count('lib', 'one two three'), count('own', 'one two')],
      )
      const [first, , attached, found, read] = seen
      const used = seen.at(-1)
      for (const kind of KINDS) {
        expect([kind, told(first!).includes(`${kind} OWN.`)]).toEqual([kind, true])
        expect([kind, told(first!).includes(`${kind} LIB.`)]).toEqual([kind, false])
        expect([kind, told(attached!).includes(`${kind} LIB.`)]).toEqual([kind, true])
        expect([kind, answers(found).includes(`${kind} LIB.`)]).toEqual([kind, true])
      }
      expect(answers(read)).toContain('THE WAY LIB.')
      expect(answers(read)).not.toContain('THE WAY OWN-CHANGED.')
      expect(answers(used)).toMatch(/^3/mu)
      expect(answers(used)).toMatch(/^2/mu)

      // The next turn reads anew what changed meanwhile; what is taken away in it is found no more from its next step.
      const away = await turn(
        [skills('read', { skill: 'own-way' })],
        [drbCall('adjust', { remove: ['lib'] })],
        find('lib'),
        [skills('read', { skill: 'lib-way' })],
      )
      expect(answers(away[1])).toContain('THE WAY OWN-CHANGED.')
      const [gone, unread] = [away[3]!, away[4]!].map(asked =>
        asked.by('tool').map(each => each.text),
      )
      const searched = gone!.slice(-3).join('\n')
      for (const kind of KINDS)
        expect([kind, searched.includes(`${kind} LIB.`)]).toEqual([kind, false])
      expect(unread!.at(-1)).not.toContain('THE WAY LIB.')
    })
  },
)

it(
  'a run that goes on after the service was started again reads what was attached in it as it was read then',
  { timeout: 240_000 },
  async () => {
    const requests: Asked[] = []
    const script: GatewayScript = request => {
      requests.push(request.asked)
      return plannedFollowing(request)
    }
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'workspace-brings-')))
    onTestFinished(() => rmSync(base, { recursive: true, force: true }))
    const waiting = { script: 'echo it-went-on', outside: 'host' }
    const wait: PlannedCall = {
      tool: 'Shell',
      arguments: { command: 'execute', intent: 'wait for the person', params: waiting },
    }
    let session = ''
    let library = ''
    const begun = async (tree: ReleaseTree) => {
      const own = await registeredProject(tree, base, 'own')
      const lib = await registeredProject(tree, base, 'lib')
      library = lib.directory
      lay(own.directory, brings('own'))
      lay(lib.directory, brings('lib'))
      const create = ['create-session', '--definition', 'general-purpose']
      const made = await cliOk(tree, [...create, '--model', 'openai/gpt-6-luna', ...own.at])
      session = String(made.body['session'])
      const scope = { instance: lib.instance, readonly: true }
      const ref = { kind: 'workspace', identity: lib.workspace, scope }
      const member = { ref, role: { name: 'lib', purpose: 'the way we work' } }
      const text = plan(
        [drbCall('adjust', { add: [member] })],
        find('lib'),
        [wait],
        [...find('lib'), skills('read', { skill: 'own-way' })],
      )
      await cliOk(tree, ['send-input', '--session', session, '--text', text])
      const card = await pendingCard(tree, session, 'the command that waits')
      expect(JSON.stringify(card)).toContain('it-went-on')
    }
    const goesOn = async (tree: ReleaseTree) => {
      const before = requests.length
      // Not what this run read: it must not come in.
      lay(library, {
        '.omne/agents/late-hand/AGENT.md': '---\nname: late-hand\nsummary: LATE.\n---\nx\n',
      })
      const card = await pendingCard(tree, session, 'the command that waits')
      await answerCard(tree, card, ['--option', 'allow-once'], 'reply-goes-on')
      await pollUntil(
        'the run to end',
        () => historyOf(tree, session),
        seen => seen.some(({ kind }) => kind === 'run.terminal'),
      )
      const last = requests.at(-1)!
      expect(requests.length).toBeGreaterThan(before)
      const found = last
        .by('tool')
        .slice(-4)
        .map(({ text }) => text)
        .join('\n')
      for (const kind of KINDS) expect([kind, found.includes(`${kind} LIB.`)]).toEqual([kind, true])
      expect(found).toContain('THE WAY OWN.')
      expect(last.carries('LATE.')).toBe(false)
    }
    await onReleaseTreeRuns({ script, permission: 'auto_permission' }, [begun, goesOn])
  },
)
