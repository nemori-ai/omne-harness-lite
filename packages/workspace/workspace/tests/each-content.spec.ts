import { expect, it } from 'vitest'
import { CONTENT_AT_ONCE, eachContent, MOST_BYTES } from '../src/landing/trees.ts'

/** Files that are as large as they say, and what was read of them at once. */
function files(sizes: Readonly<Record<string, number>>) {
  const reads: number[] = []
  return {
    reads,
    checkpoints: {
      sizes: async (states: readonly string[]) => ({
        kind: 'sized' as const,
        sizes: states.map(state => sizes[state]!),
      }),
      contents: async (states: readonly string[], most: number) => {
        const fit = states.map(state => sizes[state]! <= most)
        reads.push(states.reduce((all, state, at) => all + (fit[at] ? sizes[state]! : 0), 0))
        return {
          kind: 'contents' as const,
          contents: states.map((state, at) => (fit[at] ? new TextEncoder().encode(state) : null)),
        }
      },
    },
  }
}
const read = async (of: ReturnType<typeof files>, all: readonly (readonly (string | null)[])[]) => {
  const seen: (string | null)[][] = []
  await eachContent(
    of.checkpoints,
    all.map(states => ({ states })),
    async (_, contents) => {
      seen.push(contents.map(bytes => (bytes === null ? null : new TextDecoder().decode(bytes))))
    },
  )
  return seen
}

it('reads no more at once than fits, and one that is larger than that alone', async () => {
  const half = CONTENT_AT_ONCE / 2
  const of = files({ a: half, b: half, c: half, d: CONTENT_AT_ONCE * 2, e: 1, f: 1 })
  const all = [
    ['a', 'b'],
    [null, 'c'],
    ['d', null],
    ['e', 'f'],
  ]
  expect(await read(of, all)).toEqual(all)
  expect(of.reads).toEqual([CONTENT_AT_ONCE, half, CONTENT_AT_ONCE * 2, 2])
})

it('gives nothing for one that is larger than any that is read', async () => {
  const of = files({ a: MOST_BYTES + 1, b: 1 })
  expect(await read(of, [['a', 'b']])).toEqual([[null, 'b']])
})
