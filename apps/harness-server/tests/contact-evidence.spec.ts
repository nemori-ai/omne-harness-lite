import { describe, expect, it } from 'vitest'
import type { DomainRef } from '@omne-harness/sql-contract'
import { lockEvidence, UnitEvidence, type UnitHolds } from '../src/contact-evidence.ts'

const slot: DomainRef = { scope: { kind: 'system' }, transactionDomain: 'unit/slot/local-2' }
const session: DomainRef = {
  scope: { kind: 'tenant', tenant: 't1' },
  transactionDomain: 'session/s1',
}
const about = { tenant: 't1', execution: 'run_1/execution' }
const WHO = { pid: 4242, startedAt: '2026-12-07T01:02:03.000Z' }
const BY = 'pid=4242 started=2026-12-07T01:02:03.000Z'

function holdsOf(held: ReadonlyMap<string, number>, extra: Partial<UnitHolds> = {}) {
  const reclaimed: number[] = []
  const holds: UnitHolds = {
    holding: domain =>
      held.get(
        `${domain.scope.kind === 'tenant' ? domain.scope.tenant : 'system'}/${domain.transactionDomain}`,
      ),
    slot,
    reclaimSlot: () => reclaimed.push(1),
    sessionOf: asked => Promise.resolve(asked.execution === about.execution ? session : undefined),
    ...extra,
  }
  return { holds, reclaimed }
}

describe('what a worker of a daemon proves about work it does not run', () => {
  it('proves nothing before its storage told it what it holds', async () => {
    const evidence = new UnitEvidence(WHO)
    expect(evidence.call('c1')).toBeNull()
    expect(evidence.tool('i1')).toBeNull()
    expect(await evidence.agent('a1', about)).toBeNull()
  })

  it('proves a call and a tool instance under the unit of its own slot, naming the unit and the epoch', () => {
    const evidence = new UnitEvidence(WHO)
    const { holds, reclaimed } = holdsOf(new Map([['system/unit/slot/local-2', 4]]))
    evidence.bind(holds)
    expect(evidence.call('c1')).toEqual({
      owner: '@omne-harness/harness-server',
      record: 'unit-lock',
      revision: `system/unit/slot/local-2@4 ${BY}`,
      digest: 'call:c1',
    })
    expect(evidence.tool('i1')).toEqual({
      owner: '@omne-harness/harness-server',
      record: 'unit-lock',
      revision: `system/unit/slot/local-2@4 ${BY}`,
      digest: 'instance:i1',
    })
    expect(reclaimed).toEqual([])
  })

  it('proves nothing while it does not hold its slot, and asks for the slot again', () => {
    const evidence = new UnitEvidence(WHO)
    const { holds, reclaimed } = holdsOf(new Map([['t1/session/s1', 2]]))
    evidence.bind(holds)
    expect(evidence.call('c1')).toBeNull()
    expect(evidence.tool('i1')).toBeNull()
    expect(reclaimed).toEqual([1, 1])
  })

  it('proves an agent instance only under the session unit its execution advances, when this process holds it', async () => {
    const evidence = new UnitEvidence(WHO)
    const held = new Map([['system/unit/slot/local-2', 4]])
    evidence.bind(holdsOf(held).holds)
    expect(await evidence.agent('a1', about)).toBeNull()
    held.set('t1/session/s1', 7)
    expect(await evidence.agent('a1', about)).toEqual({
      owner: '@omne-harness/harness-server',
      record: 'unit-lock',
      revision: `t1/session/s1@7 ${BY}`,
      digest: 'instance:a1',
    })
    expect(await evidence.agent('a1', { tenant: 't1', execution: 'run_2/execution' })).toBeNull()
  })

  it('names the file its lock is on when the unit is locked through its own domain file', async () => {
    const evidence = new UnitEvidence(WHO)
    const held = new Map([
      ['system/unit/slot/local-2', 4],
      ['t1/session/s1', 7],
    ])
    evidence.bind(
      holdsOf(held, {
        file: domain =>
          domain.transactionDomain === 'session/s1' ? { dev: 16777234, ino: 9001 } : undefined,
      }).holds,
    )
    expect(await evidence.agent('a1', about)).toEqual({
      owner: '@omne-harness/harness-server',
      record: 'unit-lock',
      revision: `t1/session/s1@7 ${BY} file=16777234:9001`,
      digest: 'instance:a1',
    })
    expect(evidence.call('c1')?.revision).toBe(`system/unit/slot/local-2@4 ${BY}`)
  })

  it('proves as this very process when it is told nothing else: its pid and the instant it started', () => {
    const evidence = new UnitEvidence()
    evidence.bind(holdsOf(new Map([['system/unit/slot/local-2', 4]])).holds)
    const started = new Date(Math.round(performance.timeOrigin)).toISOString()
    expect(evidence.call('c1')?.revision).toBe(
      `system/unit/slot/local-2@4 pid=${String(process.pid)} started=${started}`,
    )
  })

  it('proves nothing again once what it was told is taken back', () => {
    const evidence = new UnitEvidence(WHO)
    const unbind = evidence.bind(holdsOf(new Map([['system/unit/slot/local-2', 4]])).holds)
    unbind()
    expect(evidence.call('c1')).toBeNull()
  })
})

describe('what the one process of a state directory proves', () => {
  it('proves by the lock it holds, and nothing without it', async () => {
    const lock = { since: '2026-12-07T00:00:00.000Z', held: () => true, release: () => undefined }
    const evidence = lockEvidence(() => lock)
    expect(evidence.call('c1')).toEqual({
      owner: '@omne-harness/harness-server',
      record: 'state-lock',
      revision: lock.since,
      digest: 'call:c1',
    })
    expect(await evidence.agent('a1', about)).toMatchObject({ digest: 'instance:a1' })
    expect(lockEvidence(() => undefined).tool('i1')).toBeNull()
  })
})
