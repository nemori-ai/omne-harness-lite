import {
  embeddingsBlock,
  packVector,
  rankingBlock,
  type Embeddings,
} from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import {
  callFailureText,
  type CallFailure,
  type ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { describe, expect, it } from 'vitest'
import { callExecutor } from '../src/calling.ts'
import { requestOf } from '../src/forming.ts'
import { attachModels, modelCallOf, type ModelsCallSource } from '../src/index.ts'
import { contentOf, shownContentOf } from '../src/outcome.ts'
import type { ReadingCommand } from '../src/reading.ts'
import { createWorld, resolved, TENANT } from './world.ts'

const sealed = (block: unknown) => [{ kind: 'sealed', block, trims: [] }] as never
const space = { name: 'a/space', dimensions: '3' }
const VECTORS = [
  [1, 0, 0],
  [0, 1, 0],
  [3, 4, 0],
]
const PACKED = VECTORS.map(vector => packVector(vector)!)
const EMBEDDED = embeddingsBlock({ space, form: 'single', vectors: PACKED } as Embeddings)
const RANKING = [
  { document: 2, score: 0.9 },
  { document: 0, score: -0.2 },
]

const { reference } = modelCallOf(TENANT, 'tcall_fixture')
async function ended(
  purpose: ReadingCommand,
  parts: never,
  { byProgram = false, maximum = 1_000_000, over = {} } = {},
) {
  const context = { signal: new AbortController().signal } as ToolSegmentContext
  const source = {
    ...createWorld().source(byProgram),
    runtime: () => ({ calls: { dispatches: async () => succeed([]) } }) as never,
  }
  attachModels({ context, limits: {}, finish: async () => ({ ok: undefined }) } as never, source)
  const value = {
    call: reference,
    result: 'mrver_1',
    outcome: 'completed',
    content: contentOf(purpose, parts),
    limit: false,
    truncated: false,
    fault: null,
    ...over,
  }
  const checkpoint = new TextEncoder().encode(
    JSON.stringify({ call: reference, model: 'm-1', purpose }),
  )
  const read = await callExecutor(maximum).resume(
    { checkpoint, response: { kind: 'answer', value } } as never,
    null,
    context,
  )
  if ('failure' in read) return { told: callFailureText(`Models ${purpose}`, read.failure) }
  if (read.ok.kind !== 'completed') throw new Error('completed')
  return read.ok.value as { text: string; data?: Record<string, unknown> }
}
const valueOf = (text: string) => JSON.parse(text.slice(text.indexOf('\n') + 1)) as unknown

describe('what an embed gave', () => {
  it('is for a reader which items are near each other, and never a vector (MD-100)', async () => {
    const answer = await ended('embed', sealed(EMBEDDED))
    if (!('text' in answer)) throw new Error('text')
    expect(answer).not.toHaveProperty('data')
    expect(valueOf(answer.text)).toEqual({
      model: 'm-1',
      space: 'a/space',
      dimensions: 3,
      items: 3,
      closest: [
        { items: [1, 2], similarity: 0.8 },
        { items: [0, 2], similarity: 0.6 },
        { items: [0, 1], similarity: 0 },
      ],
    })
    for (const packed of PACKED) expect(answer.text).not.toContain(packed)
  })

  it('is for a program the vectors, each of length one, and the space they stand in', async () => {
    const answer = await ended('embed', sealed(EMBEDDED), { byProgram: true })
    if (!('text' in answer)) throw new Error('text')
    expect(answer.data).toEqual({
      model: 'm-1',
      space: 'a/space',
      dimensions: 3,
      vectors: [
        [1, 0, 0],
        [0, 1, 0],
        [0.6, 0.8, 0],
      ],
    })
    expect(valueOf(answer.text)).not.toHaveProperty('vectors')
  })

  it('of many vectors an item is told by how many each has', async () => {
    const [one, other, third] = PACKED
    const vectors = [[one, other], [third]]
    const many = embeddingsBlock({ space, form: 'many', vectors } as Embeddings)
    const answer = await ended('embed', sealed(many), { byProgram: true })
    if (!('text' in answer)) throw new Error('text')
    expect(valueOf(answer.text)).toMatchObject({ items: 2, vectorsOfEach: [2, 1] })
    expect(answer.data?.['vectors']).toEqual([
      [
        [1, 0, 0],
        [0, 1, 0],
      ],
      [[0.6, 0.8, 0]],
    ])
  })

  it('names the ten nearest pairs of many items', async () => {
    const angles = Array.from({ length: 30 }, (_, at) => (at * at) / 700)
    const vectors = angles.map(angle => packVector([Math.cos(angle), Math.sin(angle), 0])!)
    const answer = await ended(
      'embed',
      sealed(embeddingsBlock({ space, form: 'single', vectors } as Embeddings)),
    )
    if (!('text' in answer)) throw new Error('text')
    const { closest } = valueOf(answer.text) as { closest: { items: number[] }[] }
    const pairs = angles.flatMap((one, at) =>
      angles.slice(at + 1).map((other, more) => ({ items: [at, at + 1 + more], far: other - one })),
    )
    const nearest = pairs.toSorted((a, b) => a.far - b.far).slice(0, 10)
    expect(closest.map(({ items }) => items)).toEqual(nearest.map(({ items }) => items))
  })

  it('comes late into a session without its vectors', () => {
    const shown = shownContentOf('embed', sealed(EMBEDDED))
    expect(JSON.parse(shown ?? 'null')).toMatchObject({ space: 'a/space', items: 3 })
    for (const packed of PACKED) expect(shown).not.toContain(packed)
    expect(shownContentOf('embed', sealed({ kind: 'text', text: 'x' }))).toBeUndefined()
  })
})

describe('what a rerank gave', () => {
  it.each([false, true])('is the order, by the places given (program: %s)', async byProgram => {
    const answer = await ended('rerank', sealed(rankingBlock(RANKING)), { byProgram })
    if (!('text' in answer)) throw new Error('text')
    expect(valueOf(answer.text)).toEqual({ model: 'm-1', ranking: RANKING })
    expect(answer.data).toEqual(byProgram ? { model: 'm-1', ranking: RANKING } : undefined)
  })
})

it.each([
  ['cannot be read', { over: { content: 'nonsense' } }],
  ['was cut on its way', { over: { truncated: true } }],
  ['does not fit one result', { maximum: 40 }],
])('a result that %s was paid, and is not to be sent again', async (_why, given) => {
  for (const [purpose, block] of [
    ['embed', EMBEDDED],
    ['rerank', rankingBlock(RANKING)],
  ] as const) {
    const answer = await ended(purpose, sealed(block), given)
    expect(answer).toMatchObject({
      told: expect.stringContaining('The model finished and it is charged. Do not send it again'),
    })
  }
})

describe('the request of an embed or a rerank', () => {
  const picture = {
    storage: 's',
    key: 'k',
    mediaType: 'image/png',
    bytes: '3',
    digest: `sha256:${'a'.repeat(64)}`,
  }
  const formed = async (args: object, prepare: (input: { ask: unknown }) => unknown) => {
    const world = createWorld()
    world.state.profiles = [resolved('llm', 'a/chat')]
    const source = {
      ...world.source(),
      embeddings: () => ({ prepare }),
      reranks: () => ({ prepare }),
    } as unknown as ModelsCallSource
    return requestOf(source, args as never)
  }

  it('holds each item as it was given: a text, a medium, or both as one', async () => {
    const asked: unknown[] = []
    const prepare = async ({ ask }: { ask: unknown }) => {
      asked.push(ask)
      return succeed({ kind: 'any' })
    }
    const media = { kind: 'media', ref: picture }
    const words = (text: string) => ({ kind: 'text', text })
    const items = ['a', picture, ['b', picture]]
    const read = [[words('a')], [media], [words('b'), media]]
    await formed(
      { command: 'embed', params: { model: 'm', items, purpose: 'query', dimensions: 256 } },
      prepare,
    )
    await formed(
      { command: 'rerank', params: { model: 'm', query: 'q', documents: items, top: 2 } },
      prepare,
    )
    expect(asked).toEqual([
      { items: read, purpose: 'query', dimensions: '256' },
      { query: [words('q')], documents: read, top: '2' },
    ])
  })

  it('lists every place the model does not take, and that it was free', async () => {
    const problems = [{ at: 'purpose', given: 'clustering', takes: 'it takes query, document' }]
    const refused = await formed(
      { command: 'embed', params: { model: 'm', items: ['a'], purpose: 'clustering' } },
      async () => ({
        failure: { kind: 'invalid', field: 'ask/purpose', reason: 'not-taken', problems },
      }),
    )
    expect('failure' in refused && callFailureText('Models embed', refused.failure)).toBe(
      'Models embed did not run: one thing to correct. purpose: it takes query, document; you gave clustering. Nothing was sent and nothing is charged.',
    )
  })

  it('says of a model of another kind which command asks it', async () => {
    const refused = await formed(
      { command: 'rerank', params: { model: 'a/chat', query: 'q', documents: ['a'] } },
      async () => ({
        failure: { kind: 'invalid', field: 'model', reason: 'not-a-rerank-model' },
      }),
    )
    const told = callFailureText('Models rerank', (refused as { failure: CallFailure }).failure)
    expect(told).toContain('Models chat asks it')
  })
})
