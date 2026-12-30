import {
  gapTable,
  renderBody,
  spentUnder,
  stopReason,
  type GapRow,
  type GoalRecord,
} from '@omne-harness/goal-contract'
import type { GoalView } from '@omne-harness/goal-protocol'
import { readJsonText, type JsonLimits, type JsonValue } from '@omne-harness/json-text'

const LIMITS: JsonLimits = Object.freeze({
  maxBytes: 1_000_000,
  maxDepth: 32,
  maxItems: 10_000,
  maxMembers: 1_000,
  maxStringLength: 100_000,
  maxNumberLength: 64,
})

type Says = Readonly<{ says?: string }>

function treeOf(value: unknown): JsonValue | undefined {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  return read.kind === 'ok' ? read.value : undefined
}

/** A pause as goal/v1 carries it: what the kept goal says in marks of its own is told in the sentence. */
function pauseOf(record: GoalRecord, says: Says): GoalView['state']['pause'] {
  const { state } = record
  if (state.status !== 'paused') return null
  if (state.pause.by === 'person') return state.pause
  const { by, row, exit } = state.pause
  const spent = spentUnder(record)
  return { by, row, exit, ...says, ...(spent === null ? {} : { spent }) }
}

function stateOf(record: GoalRecord): GoalView['state'] {
  const { state } = record
  const why = stopReason(record)
  const says: Says = why === null ? {} : { says: why }
  const { status, attendance, generation, revision, rounds } = state
  const standing = { status, attendance, generation, revision, rounds }
  if (state.status === 'settled') {
    const { outcome } = state
    const told = outcome.kind === 'exit' ? outcome : { kind: outcome.kind, ...says }
    return { ...standing, pause: null, outcome: told }
  }
  return { ...standing, pause: pauseOf(record, says), outcome: null }
}

/** A row as goal/v1 carries it. `source` keeps the values of its first revision: a reading of the examining side or of the person is told in `reader` alone. */
function rowOf(row: GapRow): GoalView['gap'][number] {
  const { verification, source, value, ...rest } = row
  return {
    ...rest,
    source: source === 'examiner' || source === 'person' ? null : source,
    ...(verification === null ? {} : { verification }),
    ...(source === null ? {} : { reader: source }),
    ...(value === null ? {} : { value }),
  }
}

function againOf({ wake, state }: GoalRecord): Pick<GoalView, 'again'> {
  if (wake?.notBefore === undefined || state.status !== 'active') return {}
  return { again: { times: state.interrupted ?? 1, at: wake.notBefore } }
}

/** A kept goal as the panel reads it, or nothing when its own data cannot be carried: never a goal with a part left out. */
export function viewOf(record: GoalRecord): GoalView | undefined {
  const body = treeOf(record.body)
  const progress = treeOf(record.progress)
  if (body === undefined || progress === undefined) return undefined
  const { examiner } = record.examination
  return {
    ...(examiner === null ? {} : { examiner }),
    ...againOf(record),
    state: stateOf(record),
    rendered: renderBody(record.body),
    body,
    gap: gapTable(record.body, record.readings, record.state.rounds).map(rowOf),
    progress,
    history: record.history.map(
      ({ revision, via, words, draftedBy, confirmedBy, operation, at }) => ({
        revision,
        via,
        words,
        draftedBy,
        confirmedBy,
        operation,
        at,
      }),
    ),
  }
}
