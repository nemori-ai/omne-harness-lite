// @module-tag slow
// Starts the release tree: the agent puts documents in order and places items by direct calls, then a
// program takes the vectors. The numbers reach the program alone, never the conversation (MD-100).
import { packVector } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { plan, plannedFollowing } from '../../support/planned-model.ts'
import { historyOf, onReleaseTree, pollUntil, toolResults } from '../../support/release-tree.ts'
import { answersOf, models, sessionOn } from './support.ts'

const EMBEDS = 'google/gemini-embedding-2'
const RERANKS = 'mongodb/rerank-3'
const QUERY = '夜班火车取消了'
const DOCUMENTS = ['Chop the onions.', 'The night train was cancelled.', 'Le train est annulé.']
const DIMENSIONS = 128
const direction = (at: number): readonly number[] =>
  Array.from({ length: DIMENSIONS }, (_, place) => Math.cos((place + 1) * (at + 1)))
const PACKED = DOCUMENTS.map((_, at) => packVector(direction(at))!)

/** The gateway sends every interface of a provider to one address: the body tells them apart. */
function reading() {
  const asked: Record<string, unknown>[] = []
  const script: GatewayScript = request => {
    const { posted } = request
    const answer = (body: unknown) => {
      asked.push(posted as Record<string, unknown>)
      return { status: 200, contentType: 'application/json', body: JSON.stringify(body) }
    }
    if (posted?.['model'] === RERANKS)
      return answer({
        provider: 'Voyage',
        results: [
          { index: 1, relevance_score: 0.91, document: { text: DOCUMENTS[1] } },
          { index: 2, relevance_score: 0.64, document: { text: DOCUMENTS[2] } },
        ],
        usage: { total_tokens: 41, cost: 0.000002 },
      })
    if (posted?.['model'] === EMBEDS)
      return answer({
        data: PACKED.map((embedding, index) => ({ index, embedding })),
        usage: { total_tokens: 17, cost: 0.000003 },
      })
    return plannedFollowing(request)
  }
  return { asked, script }
}

const PROGRAM = [
  `const placed = await Models.embed({ model: ${JSON.stringify(EMBEDS)}, items: ${JSON.stringify(DOCUMENTS)}, purpose: 'document', dimensions: ${String(DIMENSIONS)} })`,
  `const ranked = await Models.rerank({ model: ${JSON.stringify(RERANKS)}, query: ${JSON.stringify(QUERY)}, documents: ${JSON.stringify(DOCUMENTS)}, top: 2 })`,
  'const [one] = placed.vectors',
  'const long = one.reduce((sum, value) => sum + value * value, 0)',
  'return { of: placed.vectors.map(each => each.length), long: Math.round(long * 1000) / 1000, space: placed.space, best: ranked.ranking[0].document }',
].join('\n')

describe('embed and rerank on the release tree', () => {
  it(
    'gives a reader the order and what is near what, and a program the vectors',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const gateway = reading()
      const exitCode = await onReleaseTree(
        // The program's calls hold a share of the tenant each beside the turn's own.
        { script: gateway.script, permission: 'bypass-permissions', unacknowledgedResults: 8 },
        async tree => {
          const session = await sessionOn(tree)
          const embed = {
            model: EMBEDS,
            items: DOCUMENTS,
            purpose: 'document',
            dimensions: DIMENSIONS,
          }
          const sent = await tree.cli([
            'send-input',
            '--session',
            session,
            '--text',
            plan([
              models(
                'rerank',
                { model: RERANKS, query: QUERY, documents: DOCUMENTS, top: 2 },
                'pick the documents that match',
              ),
              models('embed', embed, 'see which documents are alike'),
              {
                tool: 'Code',
                arguments: { command: 'execute', intent: 'use the vectors', code: PROGRAM },
              },
            ]),
          ])
          expect(sent.status, sent.stderr).toBe(0)
          const entries = await pollUntil(
            'the run to end',
            () => historyOf(tree, session),
            seen => seen.some(entry => entry.kind === 'run.terminal'),
          )
          const results = toolResults(entries).join('\n')
          expect(answersOf(results, 'rerank')[0], results).toMatchObject({
            model: RERANKS,
            ranking: [
              { document: 1, score: 0.91 },
              { document: 2, score: 0.64 },
            ],
            went: expect.stringContaining('0.000002'),
          })
          expect(answersOf(results, 'embed')[0], results).toMatchObject({
            model: EMBEDS,
            space: EMBEDS,
            dimensions: DIMENSIONS,
            items: 3,
            closest: [{ items: expect.any(Array) }, {}, {}],
          })
          const value: unknown = JSON.parse(
            /\nresult:\n(.*)\ncalls:/su.exec(results)?.[1] ?? 'null',
          )
          expect(value, results).toEqual({ of: [128, 128, 128], long: 1, space: EMBEDS, best: 1 })
          const history = JSON.stringify(entries)
          for (const packed of PACKED) expect(history).not.toContain(packed.slice(0, 24))
          expect(gateway.asked).toHaveLength(4)
          expect(gateway.asked[0]).toEqual({
            model: RERANKS,
            query: QUERY,
            documents: DOCUMENTS,
            top_n: 2,
          })
          expect(gateway.asked[1]).toEqual({
            model: EMBEDS,
            input: DOCUMENTS,
            encoding_format: 'base64',
            dimensions: DIMENSIONS,
            input_type: 'search_document',
          })
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
