import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { floatsOf } from '@omne-harness/model-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { answerLimits, readEmbeddings, readRanking, usageOf } from '../src/reading/answers.ts'
import { LIMITS } from './support/test-family.ts'

function json(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), answerLimits(1_000_000, LIMITS.json))
  if (read.kind !== 'ok') throw new Error(read.kind)
  return read.value
}
const packed = (numbers: readonly number[]): string =>
  Buffer.from(Float32Array.from(numbers).buffer).toString('base64')

const DIMENSIONS = 4
const space = { name: 'one', dimensions: String(DIMENSIONS) }
const number = fc
  .double({ min: -9, max: 9, noNaN: true, noDefaultInfinity: true })
  .map(value => value + 0)
const direction = fc
  .array(number, { minLength: DIMENSIONS, maxLength: DIMENSIONS })
  .filter(numbers => Math.hypot(...numbers) > 0.01)
const answered = fc.array(direction, { minLength: 1, maxLength: 6 }).chain(vectors =>
  fc.record({
    vectors: fc.constant(vectors),
    order: fc.shuffledSubarray([...vectors.keys()], {
      minLength: vectors.length,
      maxLength: vectors.length,
    }),
    asText: fc.boolean(),
  }),
)
type Entry = { index: number; embedding: unknown }
const entriesOf = ({
  vectors,
  order,
  asText,
}: {
  vectors: readonly number[][]
  order: readonly number[]
  asText: boolean
}): Entry[] =>
  order.map(index => ({
    index,
    embedding: asText ? packed(vectors[index]!) : vectors[index]!,
  }))
const read = (data: unknown, items: number) =>
  readEmbeddings(json({ data }), { items, space, form: 'single' })

describe('the vectors an upstream answers with', () => {
  it('go to the item they are of, whatever the order they came in, at unit length (MD-95, MD-96)', () => {
    fc.assert(
      fc.property(answered, given => {
        const held = read(entriesOf(given), given.vectors.length)
        expect(held).toMatchObject({ space, form: 'single' })
        for (const [at, numbers] of given.vectors.entries()) {
          const back = floatsOf(String(held!.vectors[at]))!
          const length = Math.hypot(...numbers)
          for (const [n, value] of numbers.entries())
            expect(Math.abs(back[n]! - value / length)).toBeLessThan(1e-5)
        }
      }),
    )
  })

  const spoilings: Readonly<Record<string, (entries: Entry[]) => unknown[]>> = {
    'one missing': entries => entries.slice(1),
    'one too many': entries => [...entries, { ...entries[0]!, index: entries.length }],
    'one named twice': entries =>
      entries.length > 1 ? [...entries.slice(1), entries.at(-1)!] : [...entries, ...entries],
    'one that is not there': ([first, ...rest]) => [{ ...first!, index: 99 }, ...rest],
    'a place that is none': ([first, ...rest]) => [{ ...first!, index: 0.5 }, ...rest],
    'one of another length': ([first, ...rest]) => [{ ...first!, embedding: [1, 2, 3] }, ...rest],
    'one of nothing': ([first, ...rest]) => [{ ...first!, embedding: [0, 0, 0, 0] }, ...rest],
    'one holding no number': ([first, ...rest]) => [
      { ...first!, embedding: [1, null, 0, 0] },
      ...rest,
    ],
    'one that is not finite': ([first, ...rest]) => [
      { ...first!, embedding: packed([Infinity, 1, 1, 1]) },
      ...rest,
    ],
    'no vector at all': ([first, ...rest]) => [{ index: first!.index }, ...rest],
  }
  it.each(Object.entries(spoilings))(
    'are none with %s: not one of them is given (MD-95)',
    (_name, spoil) => {
      fc.assert(
        fc.property(answered, given => {
          expect(read(spoil(entriesOf(given)), given.vectors.length)).toBeNull()
        }),
      )
    },
  )

  it('may be many an item, each held to the same', () => {
    const form = 'many' as const
    const of = (embeddings: unknown) =>
      readEmbeddings(json({ data: [{ index: 0, embeddings }] }), { items: 1, space, form })
    const held = of([[3, 0, 0, 0], packed([0, 0, 5, 0])])
    expect(held).toMatchObject({ form })
    expect([...floatsOf(String(held!.vectors[0]![1]))!]).toEqual([0, 0, 1, 0])
    expect(of([])).toBeNull()
    expect(of([[3, 0, 0, 0], [1]])).toBeNull()
  })
})

const ranked = fc.uniqueArray(fc.nat(30), { minLength: 1, maxLength: 20 }).chain(named =>
  fc.record({
    named: fc.constant(named),
    scores: fc.array(number, { minLength: named.length, maxLength: named.length }),
  }),
)
const resultsOf = ({ named, scores }: { named: readonly number[]; scores: readonly number[] }) =>
  named.map((index, at) => ({ index, relevance_score: scores[at]!, document: { text: 'x' } }))
const DOCUMENTS = 31

describe('the order an upstream answers with', () => {
  it('names each document it was given once, the likeliest first (MD-98)', () => {
    fc.assert(
      fc.property(ranked, given => {
        const top = given.named.length
        const ranking = readRanking(json({ results: resultsOf(given) }), {
          documents: DOCUMENTS,
          top,
        })!
        expect(ranking.map(({ document }) => document).toSorted()).toEqual(given.named.toSorted())
        for (const [at, { document, score }] of ranking.entries()) {
          expect(score).toBe(given.scores[given.named.indexOf(document)])
          if (at > 0) expect(score).toBeLessThanOrEqual(ranking[at - 1]!.score)
        }
      }),
    )
  })

  it.each<[string, (results: ReturnType<typeof resultsOf>) => unknown[]]>([
    ['one missing', results => results.slice(1)],
    ['one too many', results => [...results, results[0]!]],
    ['one named twice', results => [...results.slice(0, -1), results[0]!]],
    [
      'one that is not there',
      results => [{ ...results[0]!, index: DOCUMENTS }, ...results.slice(1)],
    ],
    ['a score that is none', results => [{ index: results[0]!.index }, ...results.slice(1)]],
  ])('is none with %s', (_name, spoil) => {
    fc.assert(
      fc.property(
        ranked.filter(({ named }) => named.length > 1),
        given => {
          const asked = { documents: DOCUMENTS, top: given.named.length }
          expect(readRanking(json({ results: spoil(resultsOf(given)) }), asked)).toBeNull()
        },
      ),
    )
  })

  it('holds all documents where more are asked for than there are', () => {
    const results = [{ index: 0, relevance_score: 1 }]
    expect(readRanking(json({ results }), { documents: 1, top: 9 })).toEqual([
      { document: 0, score: 1 },
    ])
  })
})

it.each([
  [
    { usage: { total_tokens: 65, cost: 1.3e-6 }, provider: 'Cohere' },
    { tokens: '65', searches: null, cost: '0.0000013', provider: 'Cohere' },
  ],
  [
    { usage: { search_units: 1, cost: 0.002 }, provider: '' },
    { tokens: null, searches: '1', cost: '0.002', provider: null },
  ],
  [{}, { tokens: null, searches: null, cost: null, provider: null }],
])('what an answer says it used is read as it says it: %j', (answer, usage) => {
  const read = usageOf(json(answer))
  expect({ ...read, cost: read.cost === null ? null : Number(read.cost) }).toEqual({
    ...usage,
    cost: usage.cost === null ? null : Number(usage.cost),
  })
})
