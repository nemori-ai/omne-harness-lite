// @module-tag slow
// Starts the release tree: a loop reads a block of the runtime context and tells a chat node of it; another loop takes
// a PDF its input brings and reads the text of it.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import {
  planner,
  extensions,
  files,
  plannedFollowing,
  type PlannedCall,
  loops,
} from '../../support/planned-model.ts'
import { onReleaseTree, sse, textsOf } from '../../support/release-tree.ts'
import { reminders, settled } from '../dispatch/release-support.ts'
import { mediaClientOf } from '../media-access/support.ts'
import { send, uploaded, words } from '../media-intake/support.ts'
import { models, usable } from '../models/support.ts'

const PROMPT = 'loop-read-prompt: the mode is'
const PDF = new Uint8Array(
  readFileSync(
    new URL(
      '../../../../../packages/media/media-engine-pdf/tests/fixtures/passphrase.pdf',
      import.meta.url,
    ),
  ),
)
const front = (name: string, summary: string) => `---\nname: ${name}\nsummary: ${summary}\n---\n`
const leave = (out: string) => ({ to: 'end', set: { out } })
const end = { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } }
const telling = (llm: string) =>
  JSON.stringify({
    start: 'take',
    vars: { got: null, out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'read' } } },
      read: {
        kind: 'runtime_context',
        blocks: '["session.modes"]',
        exits: {
          read: { to: 'ask', set: { got: 'answer.values["session.modes"].modes.permission' } },
          refused: leave('"refused: " + answer.refused'),
          unavailable: leave('"unavailable: " + answer.unavailable'),
        },
      },
      ask: {
        kind: 'chat',
        model: JSON.stringify(llm),
        prompt: `${JSON.stringify(PROMPT + ' ')} + got`,
        exits: {
          reply: leave('answer.text'),
          failed: leave('"chat failed: " + answer.text'),
          blocked: leave('"chat blocked: " + answer.text'),
        },
      },
      end,
    },
  })
// The block is named in pieces so that the only way its name reaches a model request is a reminder of it.
const SELECTION = '(answer.values["session." + "loop-selection"])'
const SELECTING = JSON.stringify({
  start: 'take',
  vars: { out: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'read' } } },
    read: {
      kind: 'runtime_context',
      blocks: '["session." + "loop-selection"]',
      exits: {
        read: leave(`"now " + ${SELECTION}.current + ", before " + ${SELECTION}.previous`),
        refused: leave('"refused: " + answer.refused'),
        unavailable: leave('"unavailable: " + answer.unavailable'),
      },
    },
    end,
  },
})
const READING = JSON.stringify({
  start: 'take',
  vars: { doc: null, out: null },
  nodes: {
    take: {
      kind: 'take',
      exits: { taken: { to: 'read', set: { doc: 'answer.inputs[0].media[0]' } } },
    },
    read: {
      kind: 'media',
      ref: 'doc',
      as: 'text',
      exits: {
        result: leave('answer.data.text'),
        failed: leave('"media failed: " + answer.text'),
        blocked: leave('"media blocked: " + answer.text'),
      },
    },
    end,
  },
})

const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })
const publish = (name: string) =>
  extensions('publish', {
    id: `op-loop-${name}`,
    category: 'LoopDefinition',
    name,
    dir: `loops/${name}`,
  })
const using = (name: string, summary: string, graph: string): PlannedCall[][] => [
  [write(`loops/${name}/LOOP.md`, front(name, summary))],
  [write(`loops/${name}/loop.json`, graph)],
  [publish(name)],
  [loops('use', { name })],
]
const sessionOf = (stdout: string) =>
  String((JSON.parse(stdout) as { body: { session: string } }).body.session)

describe('the nodes that read, on the release tree (C215)', () => {
  it(
    'reads a block of the runtime context as the model of the session would, and a chat node is told of it',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const sent: Asked[] = []
      const script: typeof plannedFollowing = request => {
        const { asked } = request
        if (!asked.mentions(PROMPT) || asked.tools.length > 0) return plannedFollowing(request)
        sent.push(asked)
        const { model } = asked
        const provider = model.startsWith('anthropic/') ? 'Anthropic' : 'OpenAI'
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: sse([
            { model, provider, choices: [{ delta: { content: 'told' } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]),
        }
      }
      const exitCode = await onReleaseTree(
        { script, permission: 'bypass-permissions' },
        async tree => {
          const created = await tree.cli([
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          ])
          expect(created.status, created.stderr).toBe(0)
          const session = sessionOf(created.stdout)
          const ask = planner(tree)
          const llm = usable(await ask(session, [models('search', { kind: 'llm' })]))
          const said = await ask(
            session,
            ...using('telling', 'Tells a chat model the mode.', telling(llm)),
          )
          expect(said).toContain('done Loops use loop=telling changed=true')

          const input = await tree.cli(['send-input', '--session', session, '--text', 'tell it'])
          expect(input.status, input.stderr).toBe(0)
          const runs = (await settled(tree, session, 3)).entries
          const reply = runs.filter(entry => entry.kind === 'message.assistant').at(-1)
          expect(textsOf(reply?.payload)).toEqual(['told'])
          expect(sent).toHaveLength(1)
          expect(sent[0]?.transcript).toContain(`${PROMPT} bypass-permissions`)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'reads the loop the session runs and the one before its last reselection, with no reminder of the block (C103)',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const requests: Asked[] = []
      const script: typeof plannedFollowing = request => {
        requests.push(request.asked)
        return plannedFollowing(request)
      }
      const exitCode = await onReleaseTree(
        { script, permission: 'bypass-permissions' },
        async tree => {
          const created = await tree.cli([
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          ])
          expect(created.status, created.stderr).toBe(0)
          const session = sessionOf(created.stdout)
          const [first, second] = ['picking', 'picked'].map(name =>
            using(name, 'Says which loops the session selected.', SELECTING),
          ) as [PlannedCall[][], PlannedCall[][]]
          const said = await planner(tree)(
            session,
            ...first.slice(0, 3),
            ...second.slice(0, 3),
            ...first.slice(3),
            ...second.slice(3),
          )
          expect(said).toContain('done Loops use loop=picking changed=true')
          expect(said).toContain('done Loops use loop=picked changed=true')

          const input = await tree.cli(['send-input', '--session', session, '--text', 'say it'])
          expect(input.status, input.stderr).toBe(0)
          const runs = (await settled(tree, session, 2)).entries
          const reply = runs.filter(entry => entry.kind === 'message.assistant').at(-1)
          expect(textsOf(reply?.payload)).toEqual(['now picked, before picking'])
          expect(reminders(runs).filter(text => text.includes('loop-selection'))).toEqual([])
          expect(requests.length).toBeGreaterThan(0)
          expect(requests.some(asked => asked.carries('session.loop-selection'))).toBe(false)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'takes a PDF its input brings and reads the text of it',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const exitCode = await onReleaseTree(
        { script: plannedFollowing, permission: 'bypass-permissions' },
        async tree => {
          const created = await tree.cli([
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          ])
          expect(created.status, created.stderr).toBe(0)
          const session = sessionOf(created.stdout)
          const said = await planner(tree)(
            session,
            ...using('reading', 'Reads the text of the document it is given.', READING),
          )
          expect(said).toContain('done Loops use loop=reading changed=true')

          const { client, tenant } = mediaClientOf(tree.port, tree.home)
          const ref = await uploaded(client, tenant, 'loop-read-pdf', PDF, 'application/pdf')
          expect(await client['prepare-media']({ tenant, ref })).toMatchObject({
            outcome: 'succeeded',
            body: { preprocess: { kind: 'done' } },
          })
          const file = {
            kind: 'file',
            id: 'blk_file',
            visibility: { toHuman: true, toModel: true },
            ref,
            transcript: null,
          }
          expect(
            await send(tree, session, 'read-it', [words('blk_words', 'read this'), file]),
          ).toMatchObject({ outcome: 'succeeded' })
          const runs = (await settled(tree, session, 2)).entries
          const reply = runs.filter(entry => entry.kind === 'message.assistant').at(-1)
          expect(textsOf(reply?.payload).join('')).toContain('BLUE GIRAFFE 4172')
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
