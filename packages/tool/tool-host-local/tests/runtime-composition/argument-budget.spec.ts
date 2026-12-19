import { expect, it } from 'vitest'
import { accepted, fixture } from './fixture.ts'

const LONG = 'x'.repeat(1_200_000)

function longCall(world: Awaited<ReturnType<typeof fixture>>) {
  const call = world.invocation('long-arguments')
  const text = JSON.stringify({ value: LONG })
  return {
    ...call,
    request: { ...call.request, arguments: { original: text, effective: text, complete: true } },
  }
}

const worldWith = (argumentBytes?: number) =>
  fixture(
    async value => `length:${String(value.length)}`,
    undefined,
    32,
    false,
    undefined,
    undefined,
    undefined,
    base => base,
    undefined,
    false,
    undefined,
    argumentBytes,
  )

it('runs a call whose arguments are beyond its own default when the assembly gives a larger budget', async () => {
  const world = await worldWith(2_097_152)
  try {
    const delivered = await world.settled(accepted(await world.api.invoke(longCall(world))))
    expect(delivered.terminal).toMatchObject({ kind: 'completed' })
    expect(world.launches()).toBe(1)
  } finally {
    await world.close()
  }
})

it('ends the same call as failed and runs nothing when the assembly gives no budget', async () => {
  const world = await worldWith()
  try {
    const delivered = await world.settled(accepted(await world.api.invoke(longCall(world))))
    expect(delivered.terminal).toMatchObject({ kind: 'failed' })
    expect(world.launches()).toBe(0)
  } finally {
    await world.close()
  }
})
