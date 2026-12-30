import { expect, it } from 'vitest'
import { UNWRITTEN_COMMITS } from '@omne-harness/sql-contract/testing'
import { capturedBy } from '../../../src/rows/governance/settings-capture.ts'

const request = {
  identity: {
    scope: { kind: 'system' },
    transactionDomain: 'd',
    operation: 'harness.held-settings-plan',
    protocolVersion: '2',
    operationKey: 'k',
  },
  combinationVersion: 'c/1',
  manifestDigest: 'm',
  commands: [{ participant: 'p', facts: {} }],
} as const

it.each(UNWRITTEN_COMMITS)(
  'a capture $name gives nothing and logs why, and whether asking again helps',
  async ({ answer, lasting, said, name }) => {
    const told: string[] = []
    const storage = { commit: async (input: typeof request) => answer(input) } as never
    expect(await capturedBy(storage, request, message => void told.push(message))).toBeUndefined()
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('harness.held-settings-plan captured nothing')
    expect(told[0]).toContain(name.startsWith('rolled back') ? 'rolled back' : said)
    expect(told[0]?.includes('asking again does not help')).toBe(lasting)
  },
)
