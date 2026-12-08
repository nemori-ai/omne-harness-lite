import { expect, it } from 'vitest'
import { assembledContent, type AssembledModelInput } from '@omne-harness/model-contract'

const adoption = { owner: 'tests', name: 'profile', revision: '1', digest: '0'.repeat(64) }
const input: AssembledModelInput = {
  system: [],
  messages: [],
  tools: [],
  toolChoice: 'auto',
  parameters: [],
  representation: adoption,
  source: adoption,
  followUp: 'expected',
  change: 'tool-set',
  continues: 'mcall_0123456789abcdef0123456789abcdef01234567_1' as never,
}

it('keeps the content of an assembled input by reference, frozen, and drops what it says of the chain', () => {
  const content = assembledContent(input)
  expect(content).toEqual({
    system: [],
    messages: [],
    tools: [],
    toolChoice: 'auto',
    parameters: [],
    representation: adoption,
    source: adoption,
  })
  for (const key of ['system', 'messages', 'tools', 'parameters'] as const)
    expect(content[key]).toBe(input[key])
  expect(Object.isFrozen(content)).toBe(true)
})

it('keeps a replay that is turned off', () => {
  expect(assembledContent({ ...input, replay: 'off' })).toMatchObject({ replay: 'off' })
  expect('replay' in assembledContent(input)).toBe(false)
})
