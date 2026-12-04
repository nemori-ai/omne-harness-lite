// @module-tag slow
// Starts the release tree: an agent writes a loop whose nodes call models by their names, publishes it and
// selects it; the next run asks a chat model one question, puts what it said to a decision model, and
// replies by the option that model chose. Neither call goes through a tool; neither is in the history.
import { describe, expect, it } from 'vitest'
import { answeringDecisions, type AskedDecision } from '../../support/decisions-script.ts'
import {
  askerIn,
  extensions,
  files,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-calls.ts'
import { onReleaseTree, textsOf } from '../../support/release-tree.ts'
import { settled } from '../dispatch/release-support.ts'
import { models, usable } from '../models/support.ts'

const PROMPT = 'loop-named-prompt: is the build green'
const LOOP = `---
name: asking
summary: Asks a chat model one question and lets a decision model pick the way out.
---
`
const leave = (out: string) => ({ to: 'end', set: { out } })
const graphOf = (llm: string, decisions: string) =>
  JSON.stringify({
    start: 'take',
    vars: { said: null, out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'ask' } } },
      ask: {
        kind: 'chat',
        model: JSON.stringify(llm),
        prompt: JSON.stringify(PROMPT),
        system: '"Answer in one word."',
        exits: {
          reply: { to: 'pick', set: { said: 'answer.text' } },
          failed: leave('"chat failed: " + answer.text'),
          blocked: leave('"chat blocked: " + answer.text'),
        },
      },
      pick: {
        kind: 'decide',
        model: JSON.stringify(decisions),
        state: '{"said": said}',
        instructions: '"Is the build green, going by what was said?"',
        options: { holds: 'the build is green', fails: 'the build is not green' },
        exits: {
          holds: leave('"the model said " + said + " and the build holds"'),
          fails: leave('"the model said " + said + " and the build fails"'),
          refused: leave('"refused"'),
          failed: leave('"decide failed: " + answer.text'),
          blocked: leave('"decide blocked: " + answer.text'),
        },
      },
      end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } },
    },
  })

const loops = (command: string, params: Record<string, unknown> = {}): PlannedCall => ({
  tool: 'Tools',
  command: 'execute',
  params: { name: 'Loops', command, arguments: params },
})
const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })

describe('a loop whose nodes call models by their names, on the release tree (C207)', () => {
  it(
    'asks the named chat model the prompt alone and leaves by the option the named decision model chose',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const asked: AskedDecision[] = []
      const prompts: string[] = []
      const chat: typeof plannedFollowing = request => {
        if (request.body.includes(PROMPT)) prompts.push(request.body)
        return plannedFollowing(request)
      }
      const script = answeringDecisions(chat, () => ({ criterion: 'holds' }), asked)
      const options = { script, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const ask = askerIn(tree)
        const llm = usable(await ask(session, [models('search', { kind: 'llm' })]))
        const decisions = usable(await ask(session, [models('search', { kind: 'decisions' })]))
        const said = await ask(
          session,
          [write('loops/asking/LOOP.md', LOOP)],
          [write('loops/asking/loop.json', graphOf(llm, decisions))],
          [
            extensions('publish', {
              id: 'op-loop-asking',
              category: 'LoopDefinition',
              name: 'asking',
              dir: 'loops/asking',
            }),
          ],
          [loops('use', { name: 'asking' })],
        )
        expect(said).toContain('done OmneExtensions publish')
        expect(said).toContain('done Loops use loop=asking changed=true')
        // Writing the graph put the prompt into requests of the agent; only what comes after is the node's.
        const before = prompts.length

        const sent = await tree.cli(['send-input', '--session', session, '--text', 'is it green'])
        expect(sent.status, sent.stderr).toBe(0)
        const runs = (await settled(tree, session, 4)).entries
        const ends = runs.filter(entry => entry.kind === 'run.terminal')
        expect(JSON.stringify(ends.at(-1)?.payload)).toContain('"completed"')
        const reply = runs.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual(['the model said done and the build holds'])

        // The chat request is the node's alone: the named model, the system text and the prompt, no tool, no history.
        const mine = prompts.slice(before)
        expect(mine).toHaveLength(1)
        const request = JSON.parse(mine[0] ?? '{}') as {
          model: string
          tools?: unknown[]
          messages: { role: string }[]
        }
        expect(request.model).toBe(llm)
        expect(request.tools ?? []).toEqual([])
        expect(request.messages.filter(message => message.role === 'user')).toHaveLength(1)
        expect(JSON.stringify(request.messages)).not.toContain('is it green')
        expect(asked.at(-1)?.questions).toEqual({
          choice: {
            type: 'choice',
            instructions: 'Is the build green, going by what was said?',
            criteria: { holds: 'the build is green', fails: 'the build is not green' },
          },
        })
      })
      expect(exitCode).toBe(0)
    },
  )
})
