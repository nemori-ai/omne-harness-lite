import type { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { goalHost } from '../src/official-plugins/goal.ts'

const TENANT = {} as never
const found = {
  kind: 'found',
  entry: {
    name: 'examiner',
    candidate: 'c',
    execution: 'e',
    entryContract: 'n',
    modes: { permission: 'ask' },
  },
}
const over = (named: unknown) =>
  ({
    get: () =>
      named === undefined
        ? undefined
        : { named: async () => named, modesFor: () => ({ modes: { permission: 'ask' } }) },
  }) as unknown as Context
const now = (named: unknown) => goalHost.agentNow(over(named), TENANT, 'examiner')

it('the agent a session is made of is not to be had while definitions are away, cannot be read, or have none of the name', async () => {
  expect(await now(undefined)).toBeUndefined()
  expect(await now({ kind: 'unavailable' })).toBeUndefined()
  expect(await now({ kind: 'absent' })).toBeUndefined()
  expect(await now(found)).toMatchObject({
    mapped: { candidate: 'c', execution: 'e', entryContract: 'n' },
    modes: { permission: 'ask' },
  })
})
