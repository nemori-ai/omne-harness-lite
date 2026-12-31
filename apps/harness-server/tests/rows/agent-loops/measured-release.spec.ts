// @module-tag slow
// Starts the release tree: an agent writes a loop whose nodes put documents in order and find items alike by named
// models, and the next run replies by what they answered. The vectors stay with Model: neither the history nor what a
// person reads of the calls holds one (MD-100).
import { packVector } from '@omne-harness/model-contract'
import { expect, it } from 'vitest'
import { extensions, files, loops, plannedFollowing, planner } from '../../support/planned-model.ts'
import { onReleaseTree, textsOf } from '../../support/release-tree.ts'
import { settled } from '../dispatch/release-support.ts'

const RERANKS = 'mongodb/rerank-3'
const EMBEDS = 'google/gemini-embedding-2'
const DOCUMENTS = ['chop the onions', 'the night train was cancelled', 'no train ran that night']
const DIMENSIONS = 128
const direction = (angle: number) =>
  Array.from({ length: DIMENSIONS }, (_, at) => Math.cos(angle * (at + 1)))
const PACKED = [2, 0.5, 0.501].map(angle => packVector(direction(angle))!)

const LOOP = `---
name: sorting
summary: Puts documents in order and tells which are alike.
---
`
const leave = (out: string) => ({ to: 'end', set: { out } })
const GRAPH = JSON.stringify({
  start: 'take',
  vars: { first: null, out: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'order' } } },
    order: {
      kind: 'rerank',
      model: JSON.stringify(RERANKS),
      query: '"夜班火车取消了"',
      documents: JSON.stringify(DOCUMENTS),
      top: '2',
      exits: {
        ranked: { to: 'near', set: { first: 'answer.ranking[0].document' } },
        failed: leave('"rerank failed: " + answer.text'),
        blocked: leave('"rerank blocked: " + answer.text'),
      },
    },
    near: {
      kind: 'embed',
      model: JSON.stringify(EMBEDS),
      items: JSON.stringify(DOCUMENTS),
      dimensions: String(DIMENSIONS),
      exits: {
        placed: leave('"first " + string(first) + ", alike " + json(answer.closest[0].items)'),
        failed: leave('"embed failed: " + answer.text'),
        blocked: leave('"embed blocked: " + answer.text'),
      },
    },
    end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
})

const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })
const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

it(
  'orders by the named rerank model, finds alike by the named embedding model, and keeps no vector in the session',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const asked: unknown[] = []
    const script: typeof plannedFollowing = request => {
      const { posted } = request
      if (posted?.['model'] === RERANKS) {
        asked.push(posted)
        const results = [
          { index: 1, relevance_score: 0.9 },
          { index: 2, relevance_score: 0.8 },
        ]
        return json({ results, usage: { total_tokens: 9, cost: 0.000001 } })
      }
      if (posted?.['model'] !== EMBEDS) return plannedFollowing(request)
      asked.push(posted)
      const data = PACKED.map((embedding, index) => ({ index, embedding }))
      return json({ data, usage: { total_tokens: 9, cost: 0.000001 } })
    }
    const options = { script, permission: 'bypass-permissions' }
    const exitCode = await onReleaseTree(options, async tree => {
      const model = 'anthropic/claude-sonnet-5.6'
      const definition = 'general-purpose'
      const created = await tree.cli([
        'create-session',
        '--definition',
        definition,
        '--model',
        model,
      ])
      expect(created.status, created.stderr).toBe(0)
      const { body } = JSON.parse(created.stdout) as { body: { session: string } }
      const { session } = body
      const published = { category: 'LoopDefinition', name: 'sorting', dir: 'loops/sorting' }
      const said = await planner(tree)(
        session,
        [write('loops/sorting/LOOP.md', LOOP)],
        [write('loops/sorting/loop.json', GRAPH)],
        [extensions('publish', { id: 'op-loop-sorting', ...published })],
        [loops('use', { name: 'sorting' })],
      )
      expect(said).toContain('done Loops use loop=sorting changed=true')
      const sent = await tree.cli(['send-input', '--session', session, '--text', 'sort them'])
      expect(sent.status, sent.stderr).toBe(0)
      const { entries } = await settled(tree, session, 2)
      const reply = entries.filter(entry => entry.kind === 'message.assistant').at(-1)
      expect(textsOf(reply?.payload)).toEqual(['first 1, alike [1,2]'])
      expect(asked).toMatchObject([
        { model: RERANKS, query: '夜班火车取消了', documents: DOCUMENTS, top_n: 2 },
        { model: EMBEDS, input: DOCUMENTS, dimensions: DIMENSIONS },
      ])
      const log = JSON.stringify(entries)
      for (const packed of PACKED) expect(log).not.toContain(packed.slice(0, 24))
    })
    expect(exitCode).toBe(0)
  },
)
