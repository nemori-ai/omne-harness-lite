import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  createMemorySessionHistorySource,
  creation,
  evidence,
  memoryAccess,
  operationId,
  ordinaryInput,
  testingIntakeGuards,
} from '@omne-harness/session-contract/testing'
import {
  decide,
  expectedRevision,
  reduce,
  runStartInputs,
  type Adoption,
  type HistoryEntry,
  type SessionCommand,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { SESSION_INTERPRETER } from '../src/entries.ts'
import { initializationGuards } from './initialization-fixture.ts'

// A store that holds no operation: no input a command names was withdrawn or admitted before.
const HOLDS_NOTHING = { withdrawn: false, admitted: null } as const

const access = memoryAccess('tester')
const base = { tenant: access.tenant, session: access.session }

// The interpreter of another build: same owner, name and revision; the digest of its sources differs.
const build = (digest: string): Adoption => ({ ...SESSION_INTERPRETER, digest })

/** A session log written by the build `writer`: its rows and its snapshot carry that build's interpreter. */
function log() {
  const history = createMemorySessionHistorySource()
  const rows: HistoryEntry[] = []
  const commit = (
    writer: Adoption,
    previous: WorkSnapshot | null,
    command: SessionCommand,
  ): WorkSnapshot => {
    const own = command.kind === 'startRun' ? [] : initializationGuards(command, previous)
    const guards = [...own, ...testingIntakeGuards(command)]
    const material =
      previous === null
        ? undefined
        : history.read(
            previous,
            rows,
            command.kind === 'startRun'
              ? { kind: 'selected', inputs: runStartInputs(previous) }
              : { kind: 'pending', inputs: previous.pending },
          )
    const read =
      previous !== null && material !== undefined
        ? { ...previous, historyIndex: material.index }
        : previous
    const decision = decide(read, command, guards, null, {
      compaction: null,
      ingress: HOLDS_NOTHING,
      ...(material === undefined ? {} : { history: material.reads }),
    })
    if (decision.kind !== 'entries') throw new Error(`decide: ${JSON.stringify(decision)}`)
    const revision = String(
      read === null ? 1 : Number(read.revision) + 1,
    ) as WorkSnapshot['revision']
    const entries: HistoryEntry[] = decision.entries.map((entry, index) => ({
      ...entry,
      schema: writer,
      id: String(rows.length + index + 1) as HistoryEntry['id'],
      revision,
    }))
    const reduced = reduce(read, { revision, entries }, material?.reads)
    if (reduced.kind !== 'reduced') throw new Error(`reduce: ${reduced.diagnostic}`)
    rows.push(...entries)
    return {
      ...reduced.snapshot,
      interpreter: writer,
      historyIndex: history.read(reduced.snapshot, rows, {
        kind: 'pending',
        inputs: reduced.snapshot.pending,
      }).index,
    }
  }
  return { commit, rows }
}

/** What the earlier build left: a Run that holds its advance, as a server stops while it runs. */
function leftByEarlierBuild(earlier: Adoption) {
  const { commit, rows } = log()
  let s = commit(earlier, null, {
    kind: 'create',
    input: { ...base, operation: operationId('create'), creation: creation() },
  })
  s = commit(earlier, s, {
    kind: 'accept',
    input: { ...base, operation: operationId('accept-1'), value: ordinaryInput('input-1') },
  })
  s = commit(earlier, s, {
    kind: 'startRun',
    input: {
      ...base,
      operation: operationId('start'),
      entry: 'interactive',
      candidate: creation().definition.candidate,
      instance: { owner: 'agent', id: 'before' },
    },
  })
  return { commit, rows, snapshot: s }
}

const claimAfterRestart = (s: WorkSnapshot): SessionCommand => {
  if (s.run.kind !== 'active') throw new Error('no active Run')
  return {
    kind: 'claim',
    input: {
      ...base,
      operation: operationId('claim-after-restart'),
      run: s.run.run,
      instance: { owner: 'agent', id: 'after' },
      continuity: evidence('handoff'),
      expected: expectedRevision(s, 'claim'),
    },
  }
}

const digests = fc.stringMatching(/^sha256:[0-9a-f]{64}$/u)

describe('a log written by another build of the same session-log revision', () => {
  it('takes the claim of the new build after a restart', () => {
    fc.assert(
      fc.property(digests, digest => {
        const { commit, snapshot } = leftByEarlierBuild(build(digest))
        const claimed = commit(SESSION_INTERPRETER, snapshot, claimAfterRestart(snapshot))
        expect(claimed.run).toMatchObject({
          kind: 'active',
          ordinal: '2',
          advance: { instance: { owner: 'agent', id: 'after' } },
        })
      }),
      { numRuns: 20 },
    )
  })

  it('takes a new input of the new build on the snapshot the earlier build left', () => {
    fc.assert(
      fc.property(digests, digest => {
        const { commit, snapshot } = leftByEarlierBuild(build(digest))
        const accepted = commit(SESSION_INTERPRETER, snapshot, {
          kind: 'accept',
          input: { ...base, operation: operationId('accept-2'), value: ordinaryInput('input-2') },
        })
        expect(accepted.revision).toBe(String(Number(snapshot.revision) + 1))
      }),
      { numRuns: 20 },
    )
  })
})

describe('a log of another session-log revision', () => {
  const revisions = fc
    .stringMatching(/^[1-9][0-9]{0,2}$/u)
    .filter(revision => revision !== SESSION_INTERPRETER.revision)

  it('is quarantined when the snapshot was written under it', () => {
    fc.assert(
      fc.property(revisions, revision => {
        const { snapshot } = leftByEarlierBuild(SESSION_INTERPRETER)
        const other = { ...snapshot, interpreter: { ...SESSION_INTERPRETER, revision } }
        const decision = decide(other, claimAfterRestart(snapshot), [], null, {
          compaction: null,
          ingress: HOLDS_NOTHING,
        })
        if (decision.kind !== 'entries') throw new Error(JSON.stringify(decision))
        const next = String(Number(snapshot.revision) + 1) as WorkSnapshot['revision']
        expect(
          reduce(other, {
            revision: next,
            entries: decision.entries.map((entry, index) => ({
              ...entry,
              id: `${next}/${String(index)}` as HistoryEntry['id'],
              revision: next,
            })),
          }),
        ).toMatchObject({
          kind: 'quarantined',
          diagnostic: expect.stringContaining('unsupported snapshot interpreter adoption'),
        })
      }),
      { numRuns: 20 },
    )
  })

  it('is quarantined when the rows were written under it', () => {
    fc.assert(
      fc.property(revisions, revision => {
        const { rows } = leftByEarlierBuild(SESSION_INTERPRETER)
        const first = rows.filter(row => row.revision === rows[0]?.revision)
        expect(
          reduce(null, {
            revision: first[0]!.revision,
            entries: first.map(row => ({ ...row, schema: { ...SESSION_INTERPRETER, revision } })),
          }),
        ).toMatchObject({ kind: 'quarantined' })
      }),
      { numRuns: 20 },
    )
  })
})
