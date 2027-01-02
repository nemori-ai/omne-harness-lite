import { ToolCallError } from '@omne-harness/tool-contract/provider'
import { expect, it } from 'vitest'
import { createMemoryToolBodies } from '@omne-harness/tool/testing'
import { accepted, fixture } from './fixture.ts'

it('ends a call with a failed final, once, when the body store will never take what its result offloads', async () => {
  const bodies = createMemoryToolBodies()
  let puts = 0
  const none = undefined
  const world = await fixture(
    async () => 'offloaded '.repeat(20_000),
    none,
    32,
    false,
    none,
    none,
    none,
    none,
    none,
    false,
    none,
    none,
    none,
    {
      ...bodies,
      store: {
        ...bodies.store,
        put: async () => {
          puts += 1
          return { kind: 'rejected', reason: 'maxCommandBytes 2 > 1' }
        },
      },
    },
  )
  try {
    const reference = accepted(await world.api.invoke(world.invocation('refused-body')))
    expect((await world.settled(reference)).terminal).toMatchObject({
      kind: 'failed',
      cause: 'result',
      diagnostic: expect.stringContaining('the store does not take it (maxCommandBytes 2 > 1)'),
    })
    expect(puts).toBe(1)
  } finally {
    await world.close()
  }
})

it(
  'ends a call with a failed final when the ledger refuses the result of the author for good',
  { timeout: 15_000 },
  async () => {
    const world = await fixture(
      async () => 'refused-output '.repeat(6000),
      undefined,
      32,
      false,
      undefined,
      undefined,
      undefined,
      base => ({ ...base, resultPageBytes: 512 }),
    )
    try {
      const reference = accepted(await world.api.invoke(world.invocation('refused-final')))
      const delivered = await world.settled(reference)
      expect(delivered.terminal).toMatchObject({
        kind: 'failed',
        cause: 'result',
        diagnostic:
          'read_file ran to its end and its effects stand, but its result cannot be given: it is larger than one result may be (content: first-screen-exceeds-result-page). Do not send it again for the result.',
      })
      expect(world.launches()).toBe(1)
    } finally {
      await world.close()
    }
  },
)

it('gives a caller that is no program what the tool told of its failure, beside the words', async () => {
  const world = await fixture(async () => {
    throw new ToolCallError({ kind: 'closed', why: 'there is nothing at "a"', instead: null })
  })
  try {
    const delivered = await world.settled(
      accepted(await world.api.invoke(world.invocation('told'))),
    )
    expect(delivered).toMatchObject({
      terminal: { kind: 'failed', cause: 'executor' },
      effect: { kind: 'unknown' },
      value: {
        data: {
          kind: 'none',
          failure: {
            kind: 'failed',
            effect: 'none',
            message: expect.stringContaining('there is nothing at "a"'),
          },
        },
      },
    })
  } finally {
    await world.close()
  }
})

it('TL-103 keeps what a failed call has for a person beside its words, and gives it to no model and no program', async () => {
  const forPerson = { id: 'omne.call-children', text: '{"calls":[],"more":0}' }
  const world = await fixture(async () => {
    throw new ToolCallError({ kind: 'reported', text: 'the program threw', forPerson })
  })
  try {
    const { value } = await world.settled(
      accepted(await world.api.invoke(world.invocation('kept'))),
    )
    expect(value.content).toMatchObject([
      { visibility: { toHuman: true, toModel: true }, text: 'the program threw' },
      { ...forPerson, visibility: { toHuman: true, toModel: false } },
    ])
    expect(JSON.stringify(value.data)).not.toContain('calls')
  } finally {
    await world.close()
  }
})

it('ends a call as a failed result when the tool ran and gave no result that its caller can take', async () => {
  const world = await fixture(async () => {
    throw new ToolCallError({ kind: 'fault', what: 'it gave no value', effect: 'done' }, 'result')
  })
  try {
    const delivered = await world.settled(
      accepted(await world.api.invoke(world.invocation('no-value'))),
    )
    expect(delivered).toMatchObject({
      terminal: { kind: 'failed', cause: 'result' },
      value: { data: { failure: { kind: 'failed', effect: 'occurred' } } },
    })
  } finally {
    await world.close()
  }
})
