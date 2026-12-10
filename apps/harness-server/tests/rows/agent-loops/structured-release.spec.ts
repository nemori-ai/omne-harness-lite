// @module-tag slow
// Starts the release tree: an agent writes a loop whose chat node holds its reply to an output schema and whose
// code node computes on the value; the next run replies with what the program made of it.
import { describe, expect, it } from 'vitest'
import {
  askerIn,
  extensions,
  files,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-calls.ts'
import { onReleaseTree, sse, textsOf } from '../../support/release-tree.ts'
import { settled } from '../dispatch/release-support.ts'
import { models, usable } from '../models/support.ts'

const PROMPT = 'loop-structured-prompt: how many'
const LOOP = `---
name: counting
summary: Asks a chat model for a number as a value and doubles it with a program.
---
`
const OUTPUT = {
  type: 'object',
  properties: { n: { type: 'integer' } },
  required: ['n'],
  additionalProperties: false,
}
const leave = (out: string) => ({ to: 'end', set: { out } })
const graphOf = (llm: string) =>
  JSON.stringify({
    start: 'take',
    vars: { got: null, out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'ask' } } },
      ask: {
        kind: 'chat',
        model: JSON.stringify(llm),
        prompt: JSON.stringify(PROMPT),
        output: OUTPUT,
        exits: {
          reply: { to: 'run', set: { got: 'answer.value' } },
          failed: leave('"chat failed: " + answer.text'),
          blocked: leave('"chat blocked: " + answer.text'),
        },
      },
      run: {
        kind: 'code',
        program: 'return { said: "twice is " + String(input.n * 2) }',
        input: 'got',
        exits: {
          result: leave('answer.data.said'),
          failed: leave('"code failed: " + answer.text'),
          blocked: leave('"code blocked: " + answer.text'),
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

describe('a chat node that holds its reply to an output schema, on the release tree (C207)', () => {
  it(
    'sends the schema the way the interface of the named model writes it, and a code node computes on the value',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const sent: string[] = []
      // The upstream answers the node's request with JSON text, as a provider that holds the reply to the schema does.
      const script: typeof plannedFollowing = request => {
        const asked = JSON.parse(request.body) as { model?: string; tools?: unknown[] }
        if (!request.body.includes(PROMPT) || (asked.tools ?? []).length > 0)
          return plannedFollowing(request)
        sent.push(request.rawBody)
        const model = asked.model ?? 'm'
        const provider = model.startsWith('anthropic/') ? 'Anthropic' : 'OpenAI'
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: sse([
            { model, provider, choices: [{ delta: { content: '{"n": 21}' } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]),
        }
      }
      const options = { script, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const ask = askerIn(tree)
        const llm = usable(await ask(session, [models('search', { kind: 'llm' })]))
        const said = await ask(
          session,
          [write('loops/counting/LOOP.md', LOOP)],
          [write('loops/counting/loop.json', graphOf(llm))],
          [
            extensions('publish', {
              id: 'op-loop-counting',
              category: 'LoopDefinition',
              name: 'counting',
              dir: 'loops/counting',
            }),
          ],
          [loops('use', { name: 'counting' })],
        )
        expect(said).toContain('done OmneExtensions publish')
        expect(said).toContain('done Loops use loop=counting changed=true')

        const input = await tree.cli(['send-input', '--session', session, '--text', 'count it'])
        expect(input.status, input.stderr).toBe(0)
        const runs = (await settled(tree, session, 3)).entries
        const ends = runs.filter(entry => entry.kind === 'run.terminal')
        expect(JSON.stringify(ends.at(-1)?.payload)).toContain('"completed"')
        const reply = runs.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual(['twice is 42'])

        // One request of the node, and it carries the schema as the provider's own structured output.
        expect(sent).toHaveLength(1)
        const body = JSON.parse(sent[0] ?? '{}') as Record<string, unknown>
        const carried =
          (body['response_format'] as { json_schema?: { schema?: unknown } } | undefined)
            ?.json_schema?.schema ??
          (body['output_config'] as { format?: { schema?: unknown } } | undefined)?.format
            ?.schema ??
          (body['text'] as { format?: { schema?: unknown } } | undefined)?.format?.schema
        expect(carried).toEqual(OUTPUT)
        expect(body['tools'] ?? []).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )
})
