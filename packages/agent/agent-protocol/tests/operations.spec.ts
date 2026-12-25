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
    modes: { default: 'ask', modes: [] },
    extensions: [],
  },
}

describe('agent/v1', () => {
  it('is agent major 1 with three reads by login, small, and one observation', () => {
    expect([agentProtocol.name, agentProtocol.major]).toEqual(['agent', 1])
    expect(Object.keys(operations)).toEqual([
      'read-agent-definition',
      'read-session-loop',
      'list-agent-definitions',
    ])
    const listed = operations['list-agent-definitions']
    expect([
      listed.identity,
      listed.effect,
      listed.limit,
      listed.since,
      'countsAsAccess' in listed,
    ]).toEqual(['login', 'read', 'small', 3, false])
    expect(Object.keys(observations)).toEqual(['observe-session-loop'])
    const loop = operations['read-session-loop']
    expect([loop.identity, loop.effect, loop.limit, loop.since, 'countsAsAccess' in loop]).toEqual([
      'login',
      'read',
      'small',
      2,
      false,
    ])
    const watched = observations['observe-session-loop']
    expect([watched.identity, watched.since, watched.ends]).toEqual(['login', 2, []])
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

describe('list-agent-definitions (AG-70)', () => {
  const list = operations['list-agent-definitions']

  it('names the tenant, and nothing else', () => {
    expectRoundTrip(list.body, { tenant })
    for (const bad of [{}, { tenant, name: 'coding' }, { tenant, workspace: 'w' }])
      expect([bad, readSample(list.body, bad).ok]).toEqual([bad, false])
  })

  it('gives each definition its name, its type and its summary, and nothing of its body', () => {
    const coding = { name: 'coding', type: 'master', summary: 'Writes and verifies code.' }
    const reviewer = { name: 'reviewer', type: 'non-master', summary: 'Reads a change.' }
    expectRoundTrip(list.outcomes.succeeded, { definitions: [coding, reviewer] })
    expectRoundTrip(list.outcomes.succeeded, { definitions: [] })
    for (const bad of [
      { definitions: [{ ...coding, type: 'workspace' }] },
      { definitions: [{ name: 'coding', type: 'master' }] },
      { definitions: [{ ...coding, instructions: [] }] },
      { definitions: [{ ...coding, name: '' }] },
      {},
    ])
      expect([bad, readSample(list.outcomes.succeeded, bad).ok]).toEqual([bad, false])
    const unusable = [
      { name: 'broken', reason: 'the definition broken is not used' },
      { name: 'faxer', reason: 'its tool is not there', type: 'non-master' as const },
    ]
    expectRoundTrip(list.outcomes.succeeded, { definitions: [coding], unusable })
    expectRoundTrip(list.outcomes.succeeded, { definitions: [], unusable: [] })
    for (const bad of [
      [{ name: 'broken' }],
      [{ name: '', reason: 'x' }],
      [{ ...unusable[0], reason: '' }],
    ])
      expect(readSample(list.outcomes.succeeded, { definitions: [], unusable: bad }).ok).toBe(false)
    expect(Object.keys(list.outcomes).sort()).toEqual(
      ['basis-unavailable', 'denied', 'protocol-rejected', 'succeeded'].sort(),
    )
  })
})

describe('the loop of a session (C401, AG-56)', () => {
  const loop = operations['read-session-loop']
  const watched = observations['observe-session-loop']
  const session = 'a'.repeat(64)
  const named = { kind: 'named', name: 'default', version: '3' }
  const handed = { kind: 'graph', digest: `sha256:${'c'.repeat(64)}` }
  const graph = {
    start: 'take',
    nodes: { take: { kind: 'take', exits: { taken: { to: 'take' } } } },
  }
  const pinned = { pin: named, attendance: 'attended', graph }
  const standing = {
    regions: [
      {
        path: [],
        node: 'fan',
        walked: [{ node: 'model', exit: 'reply', route: 0, times: 2, max: 8 }],
        shares: ['unopened', 'open', 'withdrawing', 'returned', 'raised', 'withdrawn'],
      },
      { path: [1], node: 'work', call: 4, walked: [{ node: 'a', exit: 'b', route: 1, times: 0 }] },
    ],
    detached: [
      { node: 'build', call: 2, reference: 'ref-1' },
      { node: 'fan/ask', call: 3, reference: 'ref-2', session: `${'a'.repeat(63)}1` },
    ],
    exits: [
      { node: 'fan', exit: 'done', to: 'tell', times: 0 },
      { node: 'fan/work', exit: 'result', to: 'good', times: 2 },
    ],
  }
  const final = {
    exits: [{ node: 'fan/work', exit: 'result', to: 'good', times: 2 }],
    shares: [{ node: 'fan', returned: 1, raised: 0, withdrawn: 1 }],
    stopped: [{ node: 'fan/work', times: 1 }],
  }
  const driven = { kind: 'driven', execution: 'exec-1', loop: pinned, revision: '12', standing }

  it('names the tenant and the session, to read and to observe, and nothing else', () => {
    for (const codec of [loop.body, watched.open]) {
      expectRoundTrip(codec, { tenant, session })
      for (const bad of [{ tenant }, { tenant, session: 'short' }, { tenant, session, run: 'r' }])
        expect([bad, readSample(codec, bad).ok]).toEqual([bad, false])
    }
  })

  it('answers one of three: an execution driven, with its graph, where it stands and the revision; one nobody drives, with its graph alone; none open, with the graph the next one would adopt', () => {
    const { succeeded } = loop.outcomes
    expectRoundTrip(succeeded, driven)
    expectRoundTrip(succeeded, {
      kind: 'undriven',
      execution: 'exec-1',
      loop: { ...pinned, pin: handed, attendance: 'unattended' },
    })
    expectRoundTrip(succeeded, { kind: 'idle', next: { pin: named, graph } })
    const last = { execution: 'exec-0', standing: final }
    expectRoundTrip(succeeded, { kind: 'idle', next: { pin: handed, graph }, last })
    expectRoundTrip(loop.outcomes['not-found'], {})
  })

  it('reads no standing without a revision, none under an execution nobody drives, and no revision that is not a whole number', () => {
    const { succeeded } = loop.outcomes
    const { revision: _revision, ...unrevised } = driven
    const top = standing.regions[0]
    for (const bad of [
      unrevised,
      { ...driven, revision: 'r12' },
      { ...driven, revision: 12 },
      { ...driven, kind: 'undriven' },
      { ...driven, standing: { ...standing, regions: [] } },
      { ...driven, standing: { ...standing, regions: [{ ...top, shares: ['running'] }] } },
      { ...driven, standing: { ...standing, regions: [{ ...top, call: 0 }] } },
      { ...driven, standing: { regions: standing.regions, detached: standing.detached } },
      {
        ...driven,
        standing: { ...standing, exits: [{ node: 'fan', exit: 'done', times: 0 }] },
      },
      {
        kind: 'idle',
        next: { pin: named, graph },
        last: {
          execution: 'e',
          standing: { ...final, exits: [{ node: 'fan/work', exit: 'result', times: 2 }] },
        },
      },
      { ...driven, loop: { ...pinned, attendance: 'absent' } },
      { ...driven, loop: { ...pinned, pin: { kind: 'named', name: 'default' } } },
      { kind: 'idle', next: { pin: named, graph }, standing },
      { kind: 'idle', next: { pin: named, graph }, last: { execution: 'exec-0' } },
      {
        kind: 'idle',
        next: { pin: named, graph },
        last: { execution: 'e', pin: named, standing: final },
      },
    ])
      expect([bad, readSample(succeeded, bad).ok]).toEqual([bad, false])
  })

  it('shows two frames: where an execution stands, whole, with the execution and the revision; or that the basis changed', () => {
    expectRoundTrip(watched.frame, {
      kind: 'standing',
      execution: 'exec-1',
      revision: '0',
      standing,
    })
    expectRoundTrip(watched.frame, { kind: 'changed' })
    for (const bad of [
      { kind: 'standing', execution: 'exec-1', standing },
      { kind: 'standing', revision: '3', standing },
      { kind: 'standing', execution: 'exec-1', revision: '3' },
      { kind: 'changed', revision: '3' },
      { kind: 'ended' },
    ])
      expect([bad, readSample(watched.frame, bad).ok]).toEqual([bad, false])
  })
})
