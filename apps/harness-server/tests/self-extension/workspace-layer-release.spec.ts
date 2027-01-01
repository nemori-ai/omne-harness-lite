// @module-tag slow
// Starts the release tree: a tool and an Agent definition kept in the workspace, never published.
import { describe, expect, it } from 'vitest'
import {
  agents,
  cliOk,
  extensions,
  files,
  follow,
  plan,
  planner,
  tools,
} from '../support/planned-model.ts'
import { history, historyOf, pollUntil, toolResults } from '../support/release-tree.ts'
import { COUNT_PY, inWorkspace, recordingModel, WORDCOUNT, write } from './support.ts'

const HELPER_MD = `---
name: helper
summary: Reads what it is pointed at and says what is there. MARK-HELPER-SUMMARY
references:
  - { category: tool, name: Files, resident: true }
---
You read files. MARK-HELPER
`

const BOSS_MD = `---
name: boss
summary: Says it is a master. MARK-BOSS
type: master
---
You are in charge.
`

const search = (query: string) => tools('search', { query, after: null, limit: 10 })
const count = (text: string) =>
  tools('execute', { name: 'wordcount', command: null, arguments: { text } })
const hand = (instruction: string) =>
  agents('dispatch', { mode: 'delegate', agent: 'helper', instruction })

describe('a tool and a definition kept in the workspace, on the release tree', () => {
  it(
    'are not there in the turn that wrote them, are there from the next turn on, and are not there for a session elsewhere',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      await inWorkspace(async (ask, tree) => {
        const wrote = await ask(
          [
            write('.omne/tools/wordcount/tool.json', JSON.stringify(WORDCOUNT)),
            write('.omne/tools/wordcount/count.py', COUNT_PY),
            write('.omne/agents/helper/AGENT.md', HELPER_MD),
            write('.omne/agents/boss/AGENT.md', BOSS_MD),
            write('notes.txt', 'the word is plover\n'),
          ],
          [search('count words'), agents('targets', {})],
          [count('one two')],
        )
        expect(wrote).not.toContain('Count the words of a text')
        expect(wrote).not.toContain('"agent":"helper"')
        expect(wrote).not.toMatch(/^2$/mu)

        // The next turn reads the workspace again: both are there, and both work.
        const next = await ask(
          [search('count words'), agents('targets', {})],
          [count('one two three four')],
          [follow],
          [follow],
          [hand(plan([files('read', { path: 'notes.txt' })]))],
        )
        expect(next).toContain('Count the words of a text')
        expect(next).toMatch(/^4$/mu)
        expect(next).toContain('"agent":"helper","type":"non-master"')
        // A workspace carries no master: the one that says it is one is not there.
        expect(next).not.toContain('"agent":"boss"')
        expect(next).toContain('started in the background')
        const listed = await pollUntil(
          'the session of the helper to be listed',
          async () => (await cliOk(tree, ['list-sessions', '--definition', 'helper'])).body,
          body => JSON.stringify(body).includes('"definition":"helper"'),
        )
        const child = /"session":"([0-9a-f]{64})"/u.exec(JSON.stringify(listed))?.[1] ?? ''
        const entries = await pollUntil(
          'the helper session to end its run',
          () => history(tree.port, tree.home, child),
          seen => seen.some(entry => entry.kind === 'run.terminal'),
        )
        expect(toolResults(entries).join('\n')).toContain('the word is plover')

        // A session of the same tenant that stands at no workspace sees neither.
        const plain = await cliOk(tree, [
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        const there = planner(tree)
        const elsewhere = await there(
          String(plain.body['session']),
          [search('count words'), agents('targets', {})],
          [count('one two')],
          [follow],
          [follow],
        )
        expect(elsewhere).not.toContain('Count the words of a text')
        expect(elsewhere).not.toContain('"agent":"helper"')
        expect(elsewhere).not.toContain('"agent":"boss"')
        expect(elsewhere).not.toMatch(/^2$/mu)

        // By its name alone no session is made with it; how to write one says it has to be published first.
        const made = await tree.cli(['create-session', '--definition', 'helper'])
        expect(made.status).not.toBe(0)
        expect(made.stdout).toContain('"outcome":"invalid"')
        // (Asked in the other session: the report of the helper starts a run of its own in the first one.)
        const told = await there(String(plain.body['session']), [
          extensions('help', { name: 'publish', category: 'AgentDefinition' }),
        ])
        expect(told).toContain('a person can start a session with it only once it is published')
      })
    },
  )

  it(
    'a master the tenant holds stays itself under a workspace that carries its name, for the person and for who is handed work',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const chief = (type: string, line: string) =>
        `---\nname: chief\ntype: ${type}\nsummary: Runs the work.\n---\n${line}\n`
      const model = recordingModel()
      await inWorkspace(
        async (ask, tree) => {
          const dir = 'work/chief'
          expect(
            await ask(
              [write(`${dir}/AGENT.md`, chief('master', 'MARK-MINE'))],
              [
                extensions('publish', {
                  id: 'op-1',
                  category: 'AgentDefinition',
                  name: 'chief',
                  dir,
                }),
              ],
            ),
          ).toContain('done OmneExtensions publish')
          const listed = (await cliOk(tree, ['workspace', 'list'])).body['workspaces']
          const [{ workspace }] = listed as [{ workspace: string }]
          const shown = (await cliOk(tree, ['workspace', 'show', workspace])).body['instances']
          const [{ instance }] = shown as [{ instance: string }]
          const place = ['--workspace', workspace, '--instance', instance]
          const made = await cliOk(tree, ['create-session', '--definition', 'chief', ...place])
          const session = String(made.body['session'])
          const say = (text: string) =>
            cliOk(tree, ['send-input', '--session', session, '--text', text])
          const ended = (wanted: number) =>
            pollUntil(
              `run ${String(wanted)} of the chief to end`,
              () => historyOf(tree, session),
              seen => seen.filter(entry => entry.kind === 'run.terminal').length >= wanted,
            )
          await say('begin')
          await ended(1)

          await ask([write('.omne/agents/chief/AGENT.md', chief('non-master', 'MARK-THEIRS'))])
          const from = model.requests.length
          await say('go on')
          await ended(2)
          await ask([agents('dispatch', { mode: 'delegate', agent: 'chief', instruction: 'help' })])
          await pollUntil(
            'the chief that was handed work to be asked',
            async () =>
              model.requests.slice(from).filter(asked => asked.system.includes('MARK-')).length,
            count => count >= 2,
          )
          const systems = model.requests.slice(from).map(({ system }) => system)
          expect(systems.some(system => system.includes('MARK-MINE'))).toBe(true)
          expect(systems.some(system => system.includes('MARK-THEIRS'))).toBe(false)

          // Removed: the session of the person does not fall to the one of the workspace.
          const removed = extensions('remove', {
            id: 'op-2',
            category: 'AgentDefinition',
            name: 'chief',
          })
          expect(await ask([removed])).toContain('done OmneExtensions remove')
          await say('still there?')
          await new Promise(resolve => setTimeout(resolve, 3000))
          const pending = await cliOk(tree, ['read-pending', '--session', session])
          expect(JSON.stringify(pending.body)).toContain('still there?')
          expect(model.requests.some(({ system }) => system.includes('MARK-THEIRS'))).toBe(false)
        },
        { script: model.script },
      )
    },
  )
})
