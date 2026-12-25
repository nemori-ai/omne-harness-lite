import { expect, it } from 'vitest'
import { accepted, fixture } from './fixture.ts'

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
