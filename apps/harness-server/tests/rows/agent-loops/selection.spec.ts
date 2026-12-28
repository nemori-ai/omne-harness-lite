import { describe, expect, it } from 'vitest'
import {
  decide,
  loopSelection,
  reduce,
  type HistoryEntry,
  type RunId,
  type SessionCommand,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  createMemorySessionHistorySource,
  creation,
  evidence,
  initializationFixtureFacts,
  initializationFixtureGuard,
  memoryAccess,
  operationId,
  ordinaryInput,
  testingIntakeGuards,
} from '@omne-harness/session-contract/testing'
import { selectionOfRun } from '../../../src/rows/agent-loops/selection.ts'

const access = memoryAccess('tester')
const base = { tenant: access.tenant, session: access.session }
const history = createMemorySessionHistorySource()
const rows: HistoryEntry[] = []

// The writer of one session log in memory: decides a command, reduces what it wrote, keeps the rows.
function commit(previous: WorkSnapshot | null, command: SessionCommand): WorkSnapshot {
  const own =
    command.kind === 'create'
      ? [
          initializationFixtureGuard(
            initializationFixtureFacts(command, previous, adoptedInitializationFixture(command)),
          ),
        ]
      : []
  if (previous === null) rows.length = 0
  const material =
    previous === null
      ? undefined
      : history.read(
          previous,
          rows,
          command.kind === 'startRun'
            ? { kind: 'selected', inputs: previous.pending.slice(0, 1) }
            : { kind: 'pending', inputs: previous.pending },
        )
  const before =
    previous !== null && material !== undefined
      ? { ...previous, historyIndex: material.index }
      : previous
  const decision = decide(before, command, [...own, ...testingIntakeGuards(command)], null, {
    compaction: null,
    ingress: { withdrawn: false, admitted: null },
    ...(material === undefined ? {} : { history: material.reads }),
  })
  if (decision.kind !== 'entries') throw new Error(`decide: ${JSON.stringify(decision)}`)
  const revision = String(
    before === null ? 1 : Number(before.revision) + 1,
  ) as WorkSnapshot['revision']
  const entries = decision.entries.map((entry, index) => ({
    ...entry,
    id: String(rows.length + index + 1) as HistoryEntry['id'],
    revision,
  }))
  const reduced = reduce(before, { revision, entries }, material?.reads)
  if (reduced.kind !== 'reduced') throw new Error(`reduce: ${reduced.diagnostic}`)
  rows.push(...entries)
  const { snapshot } = reduced
  return {
    ...snapshot,
    historyIndex: history.read(snapshot, rows, { kind: 'pending', inputs: snapshot.pending }).index,
  }
}

const accepted = (name: string): SessionCommand =>
  ({
    kind: 'accept',
    input: { ...base, operation: operationId(`accept-${name}`), value: ordinaryInput(name) },
  }) as SessionCommand
const chosen = (name: string): SessionCommand => ({
  kind: 'change',
  input: {
    ...base,
    operation: operationId(`choose-${name}`),
    declaration: { kind: 'loop', name, authorization: evidence('loop') },
  },
})

describe('the loop Agent adopts for a Run, as the choose-a-loop port reads it (#2086)', () => {
  it('is the loop the Run started on though another was chosen between its start and the adoption', () => {
    const created = commit(null, {
      kind: 'create',
      input: { ...base, operation: operationId('create'), creation: creation() },
    })
    const typed = commit(created, accepted('typed'))
    const started = commit(typed, {
      kind: 'startRun',
      input: {
        ...base,
        operation: operationId('start'),
        entry: 'interactive',
        candidate: creation().definition.candidate,
        instance: { owner: 'agent', id: 'i' },
      },
    })
    if (started.run.kind !== 'active') throw new Error('no active run')
    const run: RunId = started.run.run
    const pressed = commit(started, chosen('planner'))
    const located = { session: access.session as SessionId, run, snapshot: pressed }
    expect(loopSelection(pressed)).toEqual({ kind: 'named', name: 'planner' })
    expect(selectionOfRun(located)).toEqual({ kind: 'none' })
  })

  it('is the selection now for a Run whose state kept none, as a snapshot written before it was kept', () => {
    const created = commit(null, {
      kind: 'create',
      input: { ...base, operation: operationId('create'), creation: creation() },
    })
    const typed = commit(created, accepted('typed'))
    const started = commit(typed, {
      kind: 'startRun',
      input: {
        ...base,
        operation: operationId('start'),
        entry: 'interactive',
        candidate: creation().definition.candidate,
        instance: { owner: 'agent', id: 'i' },
      },
    })
    if (started.run.kind !== 'active') throw new Error('no active run')
    const { loop: _kept, ...older } = started.run
    const pressed = commit(started, chosen('planner'))
    const snapshot = { ...pressed, run: older }
    expect(
      selectionOfRun({ session: access.session as SessionId, run: older.run, snapshot }),
    ).toEqual({
      kind: 'named',
      name: 'planner',
    })
  })
})
