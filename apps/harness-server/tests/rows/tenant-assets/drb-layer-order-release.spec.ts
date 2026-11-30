// @module-tag slow
// Starts the release tree: a DRB of two workspaces, each with a Skill of one name; the first member's is used, and the other once their order changes (S-DRB14).
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

type Call = Readonly<{ tool: 'Skills'; command: string; params: Record<string, unknown> }>
type Message = Readonly<{ role: string; content: unknown; tool_calls?: readonly unknown[] }>
type Reply = { outcome: string; body: Record<string, unknown> }

const read = (skill: string): Call => ({ tool: 'Skills', command: 'read', params: { skill } })
const plan = (...steps: readonly (readonly Call[])[]) => `PLAN ${JSON.stringify(steps)} END`
const textOf = (message: Message): string =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)

const planned = toolCallsByRequest(body => {
  const { messages } = JSON.parse(body) as { messages: readonly Message[] }
  const at = messages.findLastIndex(
    message => message.role === 'user' && /PLAN /u.test(textOf(message)),
  )
  const found = at < 0 ? null : /PLAN (.*) END/su.exec(textOf(messages[at]!))?.[1]
  if (found === null || found === undefined) return []
  const text =
    typeof messages[at]!.content === 'string' ? found : (JSON.parse(`"${found}"`) as string)
  const steps = JSON.parse(text) as readonly (readonly Call[])[]
  const done = messages
    .slice(at + 1)
    .filter(message => message.role === 'assistant' && (message.tool_calls?.length ?? 0) > 0).length
  return (steps[done] ?? []).map((call, index) => ({
    id: `call_${String(at)}_${String(done)}_${String(index)}`,
    tool: call.tool,
    arguments: JSON.stringify({ command: call.command, params: call.params }),
  }))
})

async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Reply> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as Reply
}

const SKILL = 'poster-style'
/** A Skill only the second workspace holds: the layer reads every member, not the first alone. */
const OWN = 'cobalt-fonts'
const skillText = (name: string, word: string) =>
  `---\nname: ${name}\ndescription: How posters of this project are styled.\n---\nUse the ${word} palette.\n`

/** A workspace directory holding the Skill of the shared name, its body naming its own word. */
function workspaceWith(word: string, names: readonly string[]): string {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'drb-layer-'))), word)
  mkdirSync(root)
  writeFileSync(join(root, 'README.md'), `# ${word}\n`)
  for (const name of names) {
    const file = join(root, '.omne', 'skills', name, 'SKILL.md')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, skillText(name, word))
  }
  return root
}

/** What Skills read gave the model: where the Skill came from, and its body. The byte counts and the version vary. */
function bodyOf(answer: string, name = SKILL): readonly string[] {
  const [head = '', from = '', ...body] = answer.split('\n')
  expect(head).toMatch(new RegExp(`^done Skills read skill=${name} `, 'u'))
  return [from.split(' ')[0] ?? '', body.join('\n')]
}

const options = { script: planned }

describe('the selected-resource layer of a DRB follows the order of its members (S-DRB14)', () => {
  it(
    'gives the Skill of the first workspace member, and the other one in the next turn once the two change places',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const roots = [workspaceWith('amber', [SKILL]), workspaceWith('cobalt', [SKILL, OWN])]
      const exit = await onReleaseTree(options, async tree => {
        const refs = []
        for (const root of roots) {
          const made = (await ok(tree, ['workspace', 'register', root])).body
          refs.push({
            kind: 'workspace',
            identity: String(made['workspace']),
            scope: { instance: String(made['instance']) },
          })
        }
        const services = tree.scope.get(drbKey) as DrbServices
        const { tenant, principal } = tree.registrar()
        const asker = { tenant: drbTenantOf(tenant)!, principal }
        const person = { kind: 'person', principal: 'registrar' } as const
        const created = await services.manage.create(asker, person, {
          title: 'poster',
          purpose: 'a poster in two workspaces',
          scope: '',
          members: refs.map((ref, at) => ({
            ref,
            role: { name: `ws${String(at)}`, purpose: 'a workspace of the poster' },
          })),
          request: 'two-workspaces',
        })
        if (created.kind !== 'done') throw new Error(JSON.stringify(created))
        const { id, definition } = created.value.drb

        const session = String(
          (await ok(tree, ['create-session', '--definition', 'coding'])).body['session'],
        )
        await ok(tree, ['select-resource', '--session', session, '--drb', id])
        const turn = async (runs: number, name = SKILL) => {
          await ok(tree, ['send-input', '--session', session, '--text', plan([read(name)])])
          const entries = await pollUntil(
            `${String(runs)} runs of the session end`,
            () => historyOf(tree, session),
            seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
          )
          return toolResults(entries).at(-1) ?? ''
        }

        const first = await turn(1)
        const own = await turn(2, OWN)

        const [one, two] = definition.members
        const moved = await services.manage.adjust(asker, person, id, definition.revision, {
          move: [{ id: two!.id, to: 0 }],
        })
        if (moved.kind !== 'done') throw new Error(JSON.stringify(moved))
        expect(moved.value.drb.definition.members.map(member => member.id)).toEqual([
          two!.id,
          one!.id,
        ])

        const second = await turn(3)
        expect(bodyOf(first)).toEqual(['source=workspace', 'Use the amber palette.\n'])
        expect(bodyOf(own, OWN)).toEqual(['source=workspace', 'Use the cobalt palette.\n'])
        expect(bodyOf(second)).toEqual(['source=workspace', 'Use the cobalt palette.\n'])
      })
      expect(exit).toBe(0)
    },
  )
})
