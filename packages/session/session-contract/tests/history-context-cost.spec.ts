import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AttemptId,
  BatchId,
  RunId,
  SessionAttemptRecord,
  SessionHistoryReads,
  SessionId,
  SessionTakenRecord,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { evidence } from '@omne-harness/session-contract/testing'
import { TENANT } from './storage-form-fixture.ts'
import { historyContext } from '../src/history-validation.ts'

const SESSION = 'session-1' as SessionId

const attemptOf = (at: number): SessionAttemptRecord => ({
  run: `run-${String(at)}` as RunId,
  attempt: `attempt-${String(at)}` as AttemptId,
  execution: `execution-${String(at)}`,
  ordinal: '1',
  started: evidence(`attempt-${String(at)}-started`),
})

const takenOf = (at: number): SessionTakenRecord => ({
  run: `run-${String(at)}` as RunId,
  execution: `execution-${String(at)}`,
  sequence: '1',
  source: evidence(`batch-${String(at)}`),
  batch: {
    id: `batch-${String(at)}` as BatchId,
    watermark: evidence(`watermark-${String(at)}`),
    ordered: [],
  },
  commit: evidence(`taken-${String(at)}`),
})

const root = {
  tenant: TENANT,
  session: SESSION,
  position: '7',
  source: evidence('history-root'),
}

function scene(
  attempts: readonly SessionAttemptRecord[],
  taken: readonly SessionTakenRecord[],
  read: Readonly<{
    attempts: readonly SessionAttemptRecord[]
    taken: readonly SessionTakenRecord[]
  }>,
): Readonly<{ snapshot: WorkSnapshot; reads: SessionHistoryReads }> {
  const snapshot = {
    tenant: TENANT,
    session: SESSION,
    revision: '9',
    historyIndex: { root, inputs: [], executions: [], settled: [], attempts, batches: [], taken },
  } as unknown as WorkSnapshot
  const reads = {
    root: { ...root },
    scope: { kind: 'pending', inputs: [] },
    admissions: [],
    prefixes: [],
    uninterpreted: [],
    ...read,
  } as unknown as SessionHistoryReads
  return { snapshot, reads }
}

const verdictOf = (work: () => unknown): string => {
  try {
    work()
    return 'held'
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

// What the check said before it looked records up by their key: every record read is deeply equal to one the index holds.
const everyReadIsAnOriginal = (read: readonly unknown[], originals: readonly unknown[]): boolean =>
  read.every(item => originals.some(original => JSON.stringify(item) === JSON.stringify(original)))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the records a history read hands back, held against the index of the snapshot', () => {
  it('compares each record read once, however many records the index holds', () => {
    const texts = (count: number): number => {
      const attempts = Array.from({ length: count }, (_, at) => attemptOf(at))
      const taken = Array.from({ length: count }, (_, at) => takenOf(at))
      const { snapshot, reads } = scene(attempts, taken, {
        attempts: structuredClone(attempts),
        taken: structuredClone(taken),
      })
      const written = vi.spyOn(JSON, 'stringify')
      historyContext(snapshot, reads)
      const calls = written.mock.calls.length
      written.mockRestore()
      return calls
    }
    const few = texts(50)
    const many = texts(400)
    expect(many).toBeLessThanOrEqual(few * 8 + 16)
  })

  it('writes no text at all for a record that is the very record of the index', () => {
    const attempts = Array.from({ length: 40 }, (_, at) => attemptOf(at))
    const taken = Array.from({ length: 40 }, (_, at) => takenOf(at))
    const { snapshot, reads } = scene(attempts, taken, { attempts, taken })
    const before = scene(attempts, taken, { attempts: [], taken: [] })
    const idle = vi.spyOn(JSON, 'stringify')
    historyContext(before.snapshot, before.reads)
    const without = idle.mock.calls.length
    idle.mockClear()
    historyContext(snapshot, reads)
    expect(idle.mock.calls.length).toBe(without)
  })

  it('names the list and the reason when a record read is not an original, and the list of the index that holds a key twice', () => {
    const attempts = [attemptOf(1), attemptOf(2)]
    const taken = [takenOf(1), takenOf(2)]
    const refusal = (
      read: Parameters<typeof scene>[2],
      held: readonly SessionTakenRecord[] = taken,
    ): string => {
      const { snapshot, reads } = scene(attempts, held, read)
      return verdictOf(() => historyContext(snapshot, reads))
    }
    const reason = 'not an original snapshot record'
    expect(
      JSON.parse(refusal({ attempts: [{ ...attemptOf(1), ordinal: '2' }], taken: [] })),
    ).toEqual({ kind: 'invalid', field: 'history.attempts', reason })
    expect(
      JSON.parse(refusal({ attempts: [], taken: [{ ...takenOf(1), commit: evidence('other') }] })),
    ).toEqual({ kind: 'invalid', field: 'history.taken', reason })
    expect(JSON.parse(refusal({ attempts: [], taken: [takenOf(1), takenOf(1)] }))).toMatchObject({
      field: 'history.taken',
    })
    expect(
      JSON.parse(refusal({ attempts: [], taken: [] }, [takenOf(1), takenOf(1)])),
    ).toMatchObject({ field: 'historyIndex.taken' })
  })

  it('holds or refuses exactly as a comparison of every record with every original does', () => {
    const changed = fc.constantFrom('none', 'attempt-field', 'attempt-unknown', 'taken-field')
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 5 }),
        changed,
        (count, readCount, at, change) => {
          const attempts = Array.from({ length: count }, (_, index) => attemptOf(index))
          const taken = Array.from({ length: count }, (_, index) => takenOf(index))
          const readAttempts = structuredClone(
            attempts.slice(0, readCount),
          ) as SessionAttemptRecord[]
          const readTaken = structuredClone(taken.slice(0, readCount)) as SessionTakenRecord[]
          const target = readAttempts[at]
          if (change === 'attempt-field' && target !== undefined)
            readAttempts[at] = { ...target, ordinal: '2' }
          if (change === 'attempt-unknown' && target !== undefined)
            readAttempts[at] = { ...target, attempt: 'attempt-unknown' as AttemptId }
          const takenTarget = readTaken[at]
          if (change === 'taken-field' && takenTarget !== undefined)
            readTaken[at] = { ...takenTarget, commit: evidence('another-commit') }
          const { snapshot, reads } = scene(attempts, taken, {
            attempts: readAttempts,
            taken: readTaken,
          })
          const expected =
            everyReadIsAnOriginal(readAttempts, attempts) && everyReadIsAnOriginal(readTaken, taken)
          const verdict = verdictOf(() => historyContext(snapshot, reads))
          expect(verdict === 'held').toBe(expected)
        },
      ),
      { numRuns: 300 },
    )
  })
})

it('refuses an index whose provider names an execution both settled and with a boundary', () => {
  const { snapshot, reads } = scene([], [], { attempts: [], taken: [] })
  const index = snapshot.historyIndex!
  const settled = {
    run: 'run-1' as RunId,
    execution: 'execution-1',
    started: evidence('started-1'),
  }
  const boundary = { ...settled, revision: '1', executionEvidence: evidence('head-1') }
  const both = {
    ...snapshot,
    historyIndex: { ...index, executions: [boundary], settled: [settled] },
  } as unknown as WorkSnapshot
  expect(() => historyContext(both, reads)).toThrow(/a settled execution still has a boundary/)
  const one = { ...snapshot, historyIndex: { ...index, settled: [settled] } } as WorkSnapshot
  expect(() => historyContext(one, reads)).not.toThrow()
})
