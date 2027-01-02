// @module-tag slow
// The official agents on the release tree: what a session is made with when nothing is named, what the Plugin of each brings,
// and a release without one of them or without one tool.
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { bodyOf, savedTenant } from '../r9/support.ts'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../support/release-tree.ts'
import { listedBy, settledForAll } from '../support/official-plugins.ts'
import { testAgents } from '../support/test-agents.ts'

const SONNET = 'anthropic/claude-sonnet-5.6'
const LUNA = 'openai/gpt-6-luna'
const RELEASED: readonly string[] = JSON.parse(
  readFileSync(new URL('../../config/tool-release.json', import.meta.url), 'utf8'),
).entries.map((entry: { asset: { name: string } }) => entry.asset.name)

function listening() {
  const requests: Asked[] = []
  const script = toolCallsByRequest(asked => {
    requests.push(asked)
    return []
  })
  return { requests, script }
}

const create = (tree: ReleaseTree, ...named: readonly string[]) =>
  tree.cli(['create-session', ...named])
async function made(tree: ReleaseTree, ...named: readonly string[]): Promise<string> {
  const created = await create(tree, ...named)
  expect(created.status, created.stderr + created.stdout).toBe(0)
  return String(bodyOf(created)['session'])
}

/** Asks for a session without saying of which definition, as the desktop does before a person picked one. */
const createUnnamed = (tree: ReleaseTree) =>
  tree.clients.session['create-session']({
    createCallId: 'official-agents-unnamed',
    purpose: '',
  })

/** Sends one message and gives the requests its run made. */
async function turn(
  tree: ReleaseTree,
  requests: readonly Asked[],
  session: string,
): Promise<readonly Asked[]> {
  const before = requests.length
  const ended = async () =>
    (await historyOf(tree, session)).filter(entry => entry.kind === 'run.terminal').length
  const runs = await ended()
  const at = ['--session', session, '--tenant', savedTenant(tree.home)]
  const sent = await tree.cli(['send-input', ...at, '--text', 'hi'])
  expect(sent.status, sent.stderr + sent.stdout).toBe(0)
  await pollUntil('the run to end', ended, count => count > runs)
  return requests.slice(before)
}

const namesOf = (asked: Asked | undefined) => asked?.tools.map(tool => tool.name).toSorted()
/** The name and origin of all a tenant sees of one category. A tenant that never had a session has nothing to read it from yet. */
async function listed(tree: ReleaseTree, category: string): Promise<readonly string[][]> {
  const answer = JSON.parse((await tree.cli(['asset', 'list', category, '--json'])).stdout)
  expect(answer.outcome).toBe('succeeded')
  return answer.body.items.map((item: { name: string; origin: string }) => [item.name, item.origin])
}

/** Publishes a definition as a person of the tenant does, from a directory. */
async function publish(tree: ReleaseTree, name: string, head: string): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'official-agents-')))
  writeFileSync(join(dir, 'AGENT.md'), `---\nname: ${name}\n${head}\nsummary: Helps.\n---\nHelp.\n`)
  const published = await tree.cli(['asset', 'create', `AgentDefinition:${name}`, '--dir', dir])
  expect(published.status, published.stderr + published.stdout).toBe(0)
}

/** The official definition as a tenant writes its own: the same file, under a name that is free. */
async function publishCopy(tree: ReleaseTree, name: string, copy: string): Promise<void> {
  const at = `../../../../packages/official-plugins/${name}-plugin/agents/${name}/AGENT.md`
  const written = readFileSync(new URL(at, import.meta.url), 'utf8')
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'official-agents-')))
  writeFileSync(join(dir, 'AGENT.md'), written.replace(`"name": "${name}"`, `"name": "${copy}"`))
  const published = await tree.cli(['asset', 'create', `AgentDefinition:${copy}`, '--dir', dir])
  expect(published.status, published.stderr + published.stdout).toBe(0)
}

const isOfficial = (name: string) => `${name} official`

describe('the official agents on the release tree', () => {
  it.each(['general-purpose', 'coding'])(
    'the file of %s is the same agent when a tenant brings it: a person starts with it, on the same model, with the same words and the same tools (C6)',
    { tags: ['slow'], timeout: 240_000 },
    async name => {
      const { requests, script } = listening()
      const exit = await onReleaseTree({ script }, async tree => {
        const [official] = await turn(tree, requests, await made(tree, '--definition', name))
        await publishCopy(tree, name, 'my-own')
        const [own] = await turn(tree, requests, await made(tree, '--definition', 'my-own'))
        expect(own?.model).toBe(official?.model)
        expect(own?.tools).toEqual(official?.tools)
        expect(own?.system.split('\n')).toEqual(official?.system.split('\n'))
      })
      expect(exit).toBe(0)
    },
  )

  it(
    'a session made without a name is one of general-purpose on its own model; a named model wins, a definition that names none takes the one of the deployment, and only a master is taken (C7, C9)',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const { requests, script } = listening()
      const exit = await onReleaseTree(
        { script, addedRows: [testAgents({ plain: {}, hand: { type: 'non-master' } })] },
        async tree => {
          const modelOf = async (...named: readonly string[]) => {
            const [first] = await turn(tree, requests, await made(tree, ...named))
            return first?.model
          }
          const unnamed = await createUnnamed(tree)
          if (unnamed.outcome !== 'succeeded') throw new Error(JSON.stringify(unnamed))
          const [first] = await turn(tree, requests, String(unnamed.body.session))
          expect(first?.model).toBe(LUNA)
          expect(first?.system).toContain("You are OMNE's general-purpose agent.")
          expect(await modelOf('--definition', 'coding')).toBe(SONNET)
          expect(await modelOf('--definition', 'coding', '--model', LUNA)).toBe(LUNA)
          expect(await modelOf('--definition', 'plain')).toBe(SONNET)

          await publish(tree, 'helper', 'type: non-master')
          for (const name of ['examiner', 'hand', 'helper']) {
            const refused = await create(tree, '--definition', name)
            expect(refused.status, name).not.toBe(0)
            expect(JSON.parse(refused.stdout), name).toMatchObject({
              outcome: 'invalid',
              body: { definition: { reason: 'not-master' } },
            })
          }
        },
      )
      expect(exit).toBe(0)
    },
  )

  it(
    'general-purpose has every official tool and skill at hand, and the tools of either agent are the same bytes in the next run (C10, C19)',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const { requests, script } = listening()
      const exit = await onReleaseTree({ script }, async tree => {
        for (const name of ['general-purpose', 'coding']) {
          const session = await made(tree, '--definition', name)
          const [first] = await turn(tree, requests, session)
          const [second] = await turn(tree, requests, session)
          if (name === 'general-purpose') {
            expect(namesOf(first)).toEqual(RELEASED.toSorted())
            const [, kept = ''] = first!.system.split('\n## Skills kept at hand\n')
            const skills = await listed(tree, 'skill')
            expect(skills.length).toBeGreaterThan(5)
            expect([...kept.matchAll(/^- ([a-z-]+): /gmu)].map(each => each[1]).toSorted()).toEqual(
              skills.map(([each]) => each).toSorted(),
            )
          }
          expect(first?.tools.length, name).toBeGreaterThan(0)
          expect(JSON.stringify(second?.tools), name).toBe(JSON.stringify(first?.tools))
        }
      })
      expect(exit).toBe(0)
    },
  )

  it(
    'without one official tool the session of general-purpose is made all the same, one tool short (C10)',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const { requests, script } = listening()
      const exit = await onReleaseTree({ script, withoutTools: ['Calendar'] }, async tree => {
        const [first] = await turn(
          tree,
          requests,
          await made(tree, '--definition', 'general-purpose'),
        )
        expect(namesOf(first)).toEqual(RELEASED.filter(name => name !== 'Calendar').toSorted())
      })
      expect(exit).toBe(0)
    },
  )

  it.each(['general-purpose', 'coding', 'deep-research', 'work', 'office-files'])(
    'what the registry holds with the Plugin %s and not without it is what its manifest lists, and one binding of each tool it puts (C15)',
    { tags: ['slow'], timeout: 300_000 },
    async name => {
      let without: readonly string[] = []
      await onReleaseTree(
        { script: listening().script, withoutRows: () => [name] },
        async tree => void (without = await settledForAll(tree)),
      )
      const exit = await onReleaseTree({ script: listening().script }, async tree => {
        const own = await settledForAll(tree)
        const members = await listedBy(tree, name)
        const more = own.filter(each => !without.includes(each))
        const bindings = more.filter(each => each.startsWith('tool.bindings/'))
        expect(more.filter(each => !bindings.includes(each)).toSorted()).toEqual(
          [
            ...members.map(({ point, key }) => `${point}/${key}/`),
            `plugin.plugins/${name}/`,
          ].toSorted(),
        )
        const tools = members.filter(({ point }) => point === 'tool.tools').map(({ key }) => key)
        expect(bindings).toHaveLength(tools.length)
        for (const tool of tools)
          expect(bindings.filter(each => each.includes(`"${tool}"`))).toHaveLength(1)
        expect(without.filter(each => !own.includes(each))).toEqual([])
      })
      expect(exit).toBe(0)
    },
  )

  it(
    'one is taken out of the release and the others are not: without general-purpose a session needs a name, without coding only coding is gone; put back, all are there (C16)',
    { tags: ['slow'], timeout: 360_000 },
    async () => {
      const { requests, script } = listening()
      const withoutRows = (run: number) => [['general-purpose'], ['coding'], []][run] ?? []
      const plugins = async (tree: ReleaseTree) =>
        (await listed(tree, 'plugin')).map(([name, origin]) => `${name} ${origin}`)
      const exits = await onReleaseTreeRuns({ script, withoutRows }, [
        async tree => {
          await made(tree, '--definition', 'coding')
          expect(await createUnnamed(tree)).toMatchObject({ outcome: 'invalid' })
          expect(await plugins(tree)).toEqual(
            [
              'coding',
              'deep-research',
              'goal',
              'guardian',
              'im',
              'long-run',
              'office-files',
              'work',
            ].map(isOfficial),
          )
          await publish(tree, 'mine', 'type: master')
          const [first] = await turn(tree, requests, await made(tree, '--definition', 'mine'))
          expect(first?.model).toBe(SONNET)
        },
        async tree => {
          expect(await createUnnamed(tree)).toMatchObject({ outcome: 'succeeded' })
          const gone = await create(tree, '--definition', 'coding')
          expect(JSON.parse(gone.stdout)).toMatchObject({ outcome: 'invalid' })
          expect(await listed(tree, 'AgentDefinition')).toEqual([
            ['deep-research', 'official'],
            ['examiner', 'official'],
            ['general-purpose', 'official'],
            ['im-reply', 'official'],
            ['research-designer', 'official'],
            ['research-reader', 'official'],
            ['work', 'official'],
            ['work-hand', 'official'],
            ['mine', 'customized'],
          ])
        },
        async tree => {
          expect(await createUnnamed(tree)).toMatchObject({ outcome: 'succeeded' })
          await made(tree, '--definition', 'coding')
          expect(await plugins(tree)).toEqual(
            [
              'coding',
              'deep-research',
              'general-purpose',
              'goal',
              'guardian',
              'im',
              'long-run',
              'office-files',
              'work',
            ].map(isOfficial),
          )
        },
      ])
      expect(exits).toEqual([0, 0, 0])
    },
  )
})
