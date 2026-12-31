import { expect, it } from 'vitest'
import { embeddingsShown, packVector } from '../src/index.ts'

const SPACE = { name: 'one', dimensions: '2' }
const turned = (angle: number) => packVector([Math.cos(angle), Math.sin(angle)])!

it('names the ten nearest pairs, the nearest first, by the places of their items', () => {
  const angles = [0, 1.5, 0.01, 2.9, 0.4, 2.2]
  const shown = embeddingsShown({ space: SPACE, form: 'single', vectors: angles.map(turned) })
  const pairs = angles
    .flatMap((one, at) =>
      angles.slice(at + 1).map((other, beside) => ({
        items: [at, at + 1 + beside],
        similarity: Number(Math.cos(one - other).toPrecision(4)),
      })),
    )
    .toSorted((left, right) => right.similarity - left.similarity)
  expect(shown).toEqual({
    space: 'one',
    dimensions: 2,
    items: 6,
    closest: pairs
      .slice(0, 10)
      .map(({ items, similarity }) => ({ items, similarity: expect.closeTo(similarity, 3) })),
  })
})

it('has no pair for one item, and counts the vectors of each where an item has many', () => {
  const alone = embeddingsShown({ space: SPACE, form: 'single', vectors: [turned(0)] })
  expect(alone).toMatchObject({ items: 1, closest: [] })
  const vectors = [[turned(0), turned(1)], [turned(2)]]
  expect(embeddingsShown({ space: SPACE, form: 'many', vectors })).toEqual({
    space: 'one',
    dimensions: 2,
    items: 2,
    vectorsOfEach: [2, 1],
  })
})
