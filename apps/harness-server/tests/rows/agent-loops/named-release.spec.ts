// @module-tag slow
// Starts the release tree: an agent writes a loop whose nodes call models by their names, publishes it and
// selects it; the next run asks a chat model one question, puts what it said to a decision model, and
// replies by the option that model chose. Neither call goes through a tool; neither is in the history.
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { answeringDecisions, type AskedDecision } from '../../support/decisions-script.ts'
import {
  cliOk,
  planner,
  extensions,
  files,
  plannedFollowing,
  loops,
} from '../../support/planned-model.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, textsOf } from '../../support/release-tree.ts'
import { savedTenant } from '../../r9/support.ts'
import { settled } from '../dispatch/release-support.ts'
import { models, usable } from '../models/support.ts'

/** What the chat model says to the node, which no person is shown. */
const ALONE = 'green-to-the-node'
/** An answer that says what its request took, as an upstream does: that many new tokens, none of them cached. */
const taking = (answer: Awaited<ReturnType<typeof plannedFollowing>>, input: number) => {
  const usage = {
    prompt_tokens: input,
    completion_tokens: 3,
    prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
  }
  const counted = `data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]`
  return { ...answer, body: answer.body.replace('data: [DONE]', counted) }
}
const MAIN_INPUT = 1_500
const NODE_INPUT = 300
const PROMPT = 'loop-named-prompt: is the build green'
const LOOP = `---
name: asking
summary: Asks a chat model one question and lets a decision model pick the way out.
---
`
const aroundNow = () => {
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()
  return ['--since', at(-1), '--before', at(1)]
}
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

const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })

describe('a loop whose nodes call models by their names, on the release tree (C207)', () => {
  it(
    'asks the named chat model the prompt alone and leaves by the option the named decision model chose',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const judged: AskedDecision[] = []
      const prompts: Asked[] = []
      const chat: typeof plannedFollowing = async request => {
        if (request.asked.mentions(PROMPT)) prompts.push(request.asked)
        const answer = await plannedFollowing(request)
        if (!request.asked.mentions(PROMPT) || request.asked.tools.length > 0)
          return taking(answer, MAIN_INPUT)
        // Long enough for an observation to be on the stream of this call, were it taken for the main one.
        await sleep(1_500)
        return taking({ ...answer, body: answer.body.replaceAll('done', ALONE) }, NODE_INPUT)
      }
      const script = answeringDecisions(chat, () => ({ criterion: 'holds' }), judged)
      const options = { script, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const ask = planner(tree)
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
        const at = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
        const watching = { stop: new AbortController(), frames: [] as unknown[] }
        const watched = (async () => {
          const { signal } = watching.stop
          for await (const frame of tree.clients.session.observe['observe-session'](at, { signal }))
            watching.frames.push(frame)
        })().catch(() => {})

        const reading = ['read-context-occupancy', '--session', session]
        const filled = await cliOk(tree, reading)
        expect(filled.body).toMatchObject({ kind: 'known', used: String(MAIN_INPUT) })

        const sent = await tree.cli(['send-input', '--session', session, '--text', 'is it green'])
        expect(sent.status, sent.stderr).toBe(0)
        const runs = (await settled(tree, session, 4)).entries
        const ends = runs.filter(entry => entry.kind === 'run.terminal')
        expect(JSON.stringify(ends.at(-1)?.payload)).toContain('"completed"')
        const reply = runs.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual([`the model said ${ALONE} and the build holds`])
        watching.stop.abort()
        await watched
        const seen = JSON.stringify(watching.frames)
        expect(seen).toContain('"kind":"state"')
        expect(seen).not.toContain(ALONE)
        expect(seen).not.toContain('criterion')

        // The context is as full as the last request of the loop itself left it; what the node asked aside is accounted under its command.
        expect((await cliOk(tree, reading)).body).toEqual(filled.body)
        const spent = await cliOk(tree, [
          'list-usage-records',
          '--session',
          session,
          ...aroundNow(),
        ])
        const accounted = spent.body['entries'] as readonly {
          consumer: { owner: string; purpose: string }
          usage: readonly { name: string; lexeme?: string }[]
        }[]
        const ofNode = accounted.filter(entry =>
          entry.usage.some(item => item.name === 'input' && item.lexeme === String(NODE_INPUT)),
        )
        expect(ofNode.map(entry => entry.consumer.purpose)).toEqual(['chat'])

        // The chat request is the node's alone: the named model, the system text and the prompt, no tool, no history.
        const mine = prompts.slice(before)
        expect(mine).toHaveLength(1)
        const [asked] = mine
        expect(asked?.model).toBe(llm)
        expect(asked?.tools).toEqual([])
        expect(asked?.said.map(each => each.from)).toEqual(['system', 'person'])
        expect(asked?.mentions('is it green')).toBe(false)
        expect(judged.at(-1)?.questions).toEqual({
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
