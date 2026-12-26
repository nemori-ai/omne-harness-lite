// @module-tag slow
// Several workspaces attached to one session on the release tree: the AGENTS.md of each reaches the model, and says whose it is.
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { drbsAs } from './drb-resources/person.ts'
import { cliOk, files, plan, plannedStep, type PlannedCall } from '../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../support/release-tree.ts'
import {
  drbOfWorkspaces,
  registeredProject,
  type RegisteredWorkspace,
} from '../support/workspaces.ts'

type Told = Record<string, any>
/** Every guidance block one request shows the model, in order: the lists of what is in force, and the texts. */
function guidanceIn(asked: Asked) {
  const blocks = asked.said
    .flatMap(({ text }) => text.split('\n'))
    .flatMap((line): Told[] => {
      const at = line.indexOf('{"key":"session.workspace-guidance"')
      if (at < 0) return []
      try {
        return [JSON.parse(line.slice(at)) as Told]
      } catch {
        return []
      }
    })
  const texts = blocks
    .filter(each => each['source'] !== undefined)
    .map(
      each =>
        `${String(each['scope'].root)}/${String(each['source'].path)}: ${String(each['source'].text)}`,
    )
  const list = blocks.findLast(each => each['source'] === undefined)
  const alone = list?.['scope'] == null ? [] : [{ name: basename(list['scope'].root), ...list }]
  const inForce = ((list?.['workspaces'] ?? alone) as Told[]).map(each =>
    [
      `${String(each['name'])}:`,
      ...((each['sources'] ?? []) as Told[]).map(source => String(source['path'])),
      ...((each['unread'] ?? []) as Told[]).map(({ path }) => `not ${String(path)}`),
    ].join(' '),
  )
  return { texts, inForce }
}
const rules = (at: string, ...path: readonly string[]) =>
  writeFileSync(
    join(at, ...path, 'AGENTS.md'),
    `Rules of ${[at.split('/').at(-1), ...path].join('/')}.`,
  )
const reading = (at: RegisteredWorkspace, ...path: readonly string[]) =>
  files('read', { path: join(at.directory, ...path) })

async function together(
  names: readonly string[],
  body: (
    tree: ReleaseTree,
    at: readonly RegisteredWorkspace[],
    ran: (
      session: string,
      runs: number,
      ...steps: readonly (readonly PlannedCall[])[]
    ) => Promise<readonly Asked[]>,
  ) => Promise<void>,
) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'guidance-several-')))
  onTestFinished(() => rmSync(base, { recursive: true, force: true }))
  const requests: Asked[] = []
  const script = toolCallsByRequest(asked => {
    requests.push(asked)
    return plannedStep(asked)
  })
  const exitCode = await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
    const at: RegisteredWorkspace[] = []
    for (const name of names) at.push(await registeredProject(tree, base, name))
    await body(tree, at, async (session, runs, ...steps) => {
      const before = requests.length
      await cliOk(tree, ['send-input', '--session', session, '--text', plan(...steps)])
      await pollUntil(
        `run ${String(runs)} ends`,
        () => historyOf(tree, session),
        seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
      )
      return requests.slice(before)
    })
  })
  expect(exitCode).toBe(0)
}

const sessionAt = async (tree: ReleaseTree, at: readonly string[]) =>
  String((await cliOk(tree, ['create-session', '--definition', 'coding', ...at])).body['session'])

it(
  'gives both roots from the first step and a directory of the second once the agent was in it, each with its workspace and its place',
  { tags: ['slow'], timeout: 480_000 },
  () =>
    together(['shop', 'docs'], async (tree, [shop, docs], ran) => {
      mkdirSync(join(docs!.directory, 'guide'))
      writeFileSync(join(docs!.directory, 'guide', 'note.md'), 'a note')
      rules(shop!.directory)
      rules(docs!.directory)
      rules(docs!.directory, 'guide')
      const drb = await drbOfWorkspaces(tree, [shop!, { ...docs!, readonly: true }])
      const session = await sessionAt(tree, shop!.at)
      await cliOk(tree, ['select-resource', '--session', session, '--drb', drb])
      const [first, second] = await ran(session, 1, [reading(docs!, 'guide', 'note.md')])
      expect(guidanceIn(first!)).toEqual({
        texts: [
          `${shop!.directory}/AGENTS.md: Rules of shop.`,
          `${docs!.directory}/AGENTS.md: Rules of docs.`,
        ],
        inForce: ['shop: AGENTS.md', 'docs: AGENTS.md'],
      })
      expect(guidanceIn(second!)).toEqual({
        texts: [
          ...guidanceIn(first!).texts,
          `${docs!.directory}/guide/AGENTS.md: Rules of docs/guide.`,
        ],
        inForce: ['shop: AGENTS.md', 'docs: AGENTS.md guide/AGENTS.md'],
      })
    }),
)

it(
  'takes in one attached meanwhile from the next step and lets go of one taken away; one that cannot be read is named and keeps no other out',
  { tags: ['slow'], timeout: 480_000 },
  () =>
    together(['shop', 'docs', 'api'], async (tree, [shop, docs, api], ran) => {
      for (const each of [shop, docs, api]) rules(each!.directory)
      chmodSync(join(api!.directory, 'AGENTS.md'), 0o000)
      const session = await sessionAt(tree, shop!.at)
      const [alone] = await ran(session, 1)
      expect(guidanceIn(alone!).inForce).toEqual(['shop: AGENTS.md'])
      const person = drbsAs(tree, tree.home, 6)
      const change = async (operation: string, { workspace, instance }: RegisteredWorkspace) => {
        const { seen } = (await person('attached', { session })).body['attached']
        const what = { kind: 'workspace', identity: workspace, scope: { instance } }
        const marks = operation === 'attach' ? { readonly: false } : {}
        const controlId = `${operation}-${instance}`
        const answer = await person(operation, { session, controlId, seen, what, ...marks })
        expect(answer.outcome, JSON.stringify(answer)).toBe('succeeded')
      }
      await change('attach', docs!)
      await change('attach', api!)
      const [three] = await ran(session, 2)
      expect(guidanceIn(three!)).toEqual({
        texts: [
          `${shop!.directory}/AGENTS.md: Rules of shop.`,
          `${docs!.directory}/AGENTS.md: Rules of docs.`,
        ],
        inForce: ['shop: AGENTS.md', 'docs: AGENTS.md', 'api: not AGENTS.md'],
      })
      await change('detach', docs!)
      const [two] = await ran(session, 3)
      expect(guidanceIn(two!).inForce).toEqual(['shop: AGENTS.md', 'api: not AGENTS.md'])
    }),
)
