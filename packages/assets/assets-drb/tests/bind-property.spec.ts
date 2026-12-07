import { expect, it } from 'vitest'
import { ASKER, ROLE, asset, assetWorld } from './world.ts'

const NAMES = [undefined, 'skill', 'review', 'tool', 'other', '']

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0
    return state / 2 ** 32
  }
}

it('binds every command only to the extension of the member', async () => {
  const answer = await assetWorld().kind.operations(asset('object'), ROLE, ASKER)
  if (answer.state !== 'supported') throw new Error(answer.reason)
  const next = random(1816)
  const pick = () => NAMES[Math.floor(next() * NAMES.length)]
  const seen = new Set<string>()
  for (let round = 0; round < 2000; round += 1) {
    const spec = answer.value[Math.floor(next() * answer.value.length)]!
    const category = pick()
    const name = pick()
    const input = {
      ...(spec.name === 'show' || spec.name === 'impact' ? {} : { id: 'x' }),
      ...(category === undefined ? {} : { category }),
      ...(name === undefined ? {} : { name }),
    }
    seen.add(`${spec.name} ${JSON.stringify(input)}`)
    const bound = spec.bind(input, { as: 'object' })
    const ours = (category ?? 'skill') === 'skill' && (name ?? 'review') === 'review'
    expect([spec.name, input, bound.ok]).toEqual([spec.name, input, ours])
    if (bound.ok) expect(bound.arguments).toEqual({ ...input, category: 'skill', name: 'review' })
  }
  console.info(`asset bind property: ${String(seen.size)} different inputs`)
  expect(seen.size).toBeGreaterThan(100)
})
