import { expect, it } from 'vitest'
import { ASKER, ROLE, canvasWorld, pile } from './world.ts'

const IDS = ['a', 'b', 'c', 'd', 'e', 'z']
const PILES = [undefined, 'p1', 'p2', 'p9', '']
const IN_P1 = new Set(['a', 'b'])

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0
    return state / 2 ** 32
  }
}

it('binds only this pile, and takes out only the items in it', async () => {
  const answer = await canvasWorld().kind.operations(pile(), ROLE, ASKER)
  if (answer.state !== 'supported') throw new Error(answer.reason)
  const spec = (name: string) => answer.value.find(each => each.name === name)!
  const next = random(1816)
  const seen = new Set<string>()
  for (let round = 0; round < 2000; round += 1) {
    const items = IDS.filter(() => next() < 0.4)
    const named = PILES[Math.floor(next() * PILES.length)]
    const input = { items, ...(named === undefined ? {} : { pile: named }) }
    seen.add(JSON.stringify(input))
    const ours = named === undefined || named === 'p1'
    const put = spec('put-in').bind(input, undefined)
    const out = spec('take-out').bind(input, undefined)
    expect([input, put.ok]).toEqual([input, ours && items.length > 0])
    expect([input, out.ok]).toEqual([
      input,
      ours && items.length > 0 && items.every(each => IN_P1.has(each)),
    ])
    if (put.ok) expect(put.arguments).toEqual({ pile: 'p1', items })
  }
  console.info(`pile bind property: ${String(seen.size)} different inputs`)
  expect(seen.size).toBeGreaterThan(200)
})
