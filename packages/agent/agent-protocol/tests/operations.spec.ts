import { describe, expect, it } from 'vitest'
import { agentProtocol } from '@omne-harness/agent-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations, observations } = agentProtocol
const read = operations['read-agent-definition']
const adoption = (name: string) => ({
  owner: '@omne-harness/server-entry',
  name,
  revision: '1',
  digest: `sha256:${'a'.repeat(64)}`,
})
const official = {
  source: 'official',
  adoption: adoption('coding'),
  definition: { name: 'coding', type: 'master', prompt: { system: 'You write code.' } },
  runtime: {
    execution: adoption('coding/execution'),
    entryContract: adoption('coding/entry'),
    requiredIdentities: [{ capability: 'tool', name: 'Files' }],
    modes: { default: 'build', modes: [{ id: 'build' }] },
    extensions: [{ point: 'loop.after-turn', key: 'goal' }],
    initialModelSelection: { route: 'openrouter/anthropic/claude' },
  },
  digest: `sha256:${'b'.repeat(64)}`,
}
const held = {
  ...official,
  source: 'held',
  adoption: { ...adoption('reviewer'), owner: '@omne-harness/assets' },
  definition: { name: 'reviewer', type: 'non-master' },
  runtime: {
    execution: adoption('custom/execution'),
    entryContract: adoption('custom/entry'),
    requiredIdentities: [],
    modes: { default: 'ask', modes: [] },
    extensions: [],
  },
}

describe('agent/v1', () => {
  it('is agent major 1 with one read by login, small, and no observation', () => {
    expect([agentProtocol.name, agentProtocol.major]).toEqual(['agent', 1])
    expect(Object.keys(operations)).toEqual(['read-agent-definition'])
    expect(Object.keys(observations)).toEqual([])
    expect([read.identity, read.effect, read.limit, 'countsAsAccess' in read]).toEqual([
      'login',
      'read',
      'small',
      false,
    ])
  })

  it('answers the definition or not found, with the fixed refusals of a read and nothing of a commit', () => {
    const outcomes = Object.keys(read.outcomes).sort()
    expect(outcomes).toEqual(
      ['basis-unavailable', 'denied', 'not-found', 'protocol-rejected', 'succeeded'].sort(),
    )
  })
})

describe('read-agent-definition (AG-63)', () => {
  it('names the tenant and the definition, and nothing else', () => {
    expectRoundTrip(read.body, { tenant, name: 'coding' })
    for (const bad of [
      { tenant },
      { tenant, name: '' },
      { tenant, name: 'coding', workspace: 'w' },
    ])
      expect([bad, readSample(read.body, bad).ok]).toEqual([bad, false])
  })

  it('gives the source, the adoption, the whole definition, the runtime and the digest', () => {
    expectRoundTrip(read.outcomes.succeeded, official)
    expectRoundTrip(read.outcomes.succeeded, held)
    expectRoundTrip(read.outcomes['not-found'], {})
  })

  it('gives no resident reference and no source but the two', () => {
    const residents = [{ category: 'skill', name: 'review' }]
    for (const bad of [
      { ...official, runtime: { ...official.runtime, residentReferences: residents } },
      { ...official, source: 'workspace' },
      { ...official, adoption: { ...official.adoption, digest: undefined } },
    ])
      expect(readSample(read.outcomes.succeeded, bad).ok).toBe(false)
  })
})
