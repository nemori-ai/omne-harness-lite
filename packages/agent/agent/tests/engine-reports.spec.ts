import { NO_STANDING } from '@omne-harness/agent-contract/testing'
import { describe, expect, it } from 'vitest'
import type {
  Failure,
  LoopFailure,
  LoopRecordEntry,
  LoopRecordRead,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { LoopDrive, drivenLoop, type LoopEngineDependencies } from '../src/engine/drive.ts'
import type { DriveFor } from '../src/engine/drive-for.ts'
import { createAgentMeasurer } from '../src/measure.ts'
import { OFFICIAL_LOOP } from '../src/official-loop/index.ts'
import { evidence, execution, operation } from './journal-support.ts'
import { alice } from './loop-support.ts'

const FAILURE: LoopFailure = {
  kind: 'node-failed',
  category: 'exception',
  failureKind: 'invalid',
  diagnostic: 'boom',
  at: '2026-01-01T00:00:00.000Z',
  cause: evidence('stopped'),
}
const ADOPTED: LoopRecordEntry = {
  kind: 'adopted',
  adoption: { name: 'script', version: 'v1', attendance: 'attended', closing: 'custody' },
}
const FAILED: LoopRecordEntry = {
  kind: 'finished',
  standing: NO_STANDING,
  outcome: { kind: 'fail', failure: FAILURE },
}
const CANCELLED: readonly LoopRecordEntry[] = [
  { kind: 'cancelled', control: operation('cancel-1') },
  { kind: 'finished', standing: NO_STANDING, outcome: { kind: 'cancelled' } },
]
const DOWN = { kind: 'unavailable', owner: 'agentConditions', diagnostic: 'down' } as const

// A drive over a record that reads as `entries`; its commits answer in `commits` order, then ok.
function driveOn(entries: readonly LoopRecordEntry[], commits: Outcome<unknown, Failure>[] = []) {
  const ended: LoopFailure[] = []
  const waits: unknown[] = []
  const read = { revision: '2', entries, controls: [], effects: [] } as unknown as LoopRecordRead
  const journal = {
    loadLoop: async () => succeed(read),
    appendLoop: async () => commits.shift() ?? succeed({}),
  }
  const clock = { now: async () => succeed('2026-01-01T00:00:00.000Z') }
  const deps = { loops: { journal }, clock } as unknown as LoopEngineDependencies<string, never>
  const of = {
    access: alice,
    execution: execution(),
    delaysMs: [1_000],
    loop: drivenLoop(OFFICIAL_LOOP.definition),
    transitionLimit: 100,
    nested: () => [],
    measurer: createAgentMeasurer(undefined),
    endedFailed: (failure: LoopFailure) => ended.push(failure),
    waiting: (failure: unknown, calls: number) => waits.push([failure, calls]),
  } as unknown as DriveFor<string>
  return { drive: new LoopDrive(deps, of), ended, waits, read }
}

describe('what a drive of the loop engine reports to the runtime', () => {
  it('reports the failed end it reads on the record, though it did not write it', async () => {
    const { drive, ended } = driveOn([ADOPTED, FAILED])
    expect(await drive.run(new AbortController().signal)).toBeNull()
    expect(ended).toEqual([FAILURE])
  })

  it('reports a failed end once when it wrote the end and then reads it', async () => {
    const { drive, ended, read } = driveOn([ADOPTED, FAILED])
    expect(await drive.commit(read, 0, 'stopped', { append: [FAILED] })).toBe('progress')
    expect(await drive.run(new AbortController().signal)).toBeNull()
    expect(ended).toEqual([FAILURE])
  })

  it('reports a failed end whose commit answered unknown once, when the commit is recognised', async () => {
    const unknown = fail<Failure>({
      kind: 'commit-unknown',
      operation: operation('loop-0-stopped'),
    })
    const { drive, ended, read } = driveOn([ADOPTED, FAILED], [unknown])
    expect(await drive.commit(read, 0, 'stopped', { append: [FAILED] })).toBe('idle')
    expect(ended).toEqual([])
    expect(await drive.run(new AbortController().signal)).toBeNull()
    expect(ended).toEqual([FAILURE])
  })

  it('negative control: an end that is not a failure is not reported', async () => {
    const { drive, ended } = driveOn([ADOPTED, ...CANCELLED])
    expect(await drive.run(new AbortController().signal)).toBeNull()
    expect(ended).toEqual([])
  })

  it('reports a dependency wait once: the same owner and diagnostic at the same call is the same wait', () => {
    const { drive, waits } = driveOn([ADOPTED])
    expect(drive.unless(DOWN)).toBe('idle')
    expect(drive.unless(DOWN)).toBe('idle')
    expect(drive.unless({ kind: 'busy' })).toBe('idle')
    const again = { ...DOWN, diagnostic: 'still down, another way' }
    expect(drive.unless(again)).toBe('idle')
    expect(waits).toEqual([
      [DOWN, 0],
      [again, 0],
    ])
  })
})

describe('how a drive takes the answer of a port', () => {
  const reclaimed = { kind: 'reclaimed' } as Failure

  it('takes a material reclaimed while the loop still needs it as a node fault and goes on to close: no lost attachment (Agent SPEC 186)', async () => {
    const { drive } = driveOn([ADOPTED])
    expect(await drive.unless(reclaimed)).toBe('progress')
    expect(await drive.unless(reclaimed)).toEqual({ kind: 'lost', failure: reclaimed })
  })

  it('negative control: its own refusal loses the attachment and is no node fault', async () => {
    const denied = { kind: 'denied', action: 'commit' } as Failure
    const { drive } = driveOn([ADOPTED])
    expect(await drive.unless(denied)).toEqual({ kind: 'lost', failure: denied })
  })
})
