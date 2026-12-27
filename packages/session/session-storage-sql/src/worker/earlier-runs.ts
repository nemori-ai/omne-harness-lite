import type {
  AttemptId,
  RunId,
  SessionAttemptRecord,
  SessionControlOrigin,
  SessionOperationId,
} from '@omne-harness/session-contract'
import type { WorkIndexInput } from './history-index.ts'
import { plant, type Planted, type Reader, type Scope } from './history-rows.ts'
import { attemptIn, attemptRowOf, grantsAfter, startOf, type Start } from './run-rows.ts'
import { big } from './support.ts'

// The rows an index holds begin with the current session of the thread. What live work of an earlier
// one still names is looked up by itself: a Run there is over, so what was read of it stays right.

type EarlierRun = Readonly<{
  start: Start
  attempts: readonly SessionAttemptRecord[]
  rows: number
}>
export type EarlierRows = Readonly<{
  runs: Map<string, EarlierRun>
  controls: Map<string, SessionControlOrigin>
}>

const HELD = 32

export const noEarlier = (): EarlierRows => ({ runs: new Map(), controls: new Map() })
/** For the copy of an index that takes in an open transaction: what is read there must not stay when it is rolled back. */
export const copyOf = ({ runs, controls }: EarlierRows): EarlierRows => ({
  runs: new Map(runs),
  controls: new Map(controls),
})

function hold<T>(held: Map<string, T>, key: string, value: T): T {
  held.delete(key)
  held.set(key, value)
  for (const oldest of held.keys()) {
    if (held.size <= HELD) break
    held.delete(oldest)
  }
  return value
}

type Place = Readonly<{ read: Reader; scope: Scope }>

function entryAt({ read, scope }: Place, position: bigint): Planted | undefined {
  const [row] = read(
    'SELECT position, revision, entry FROM sl_entry WHERE tenant = ? AND session = ? AND position = ? LIMIT ?',
    [scope.tenant, scope.session, position],
    1,
  )
  return row === undefined ? undefined : plant(row)
}

function nearest(
  { read, scope }: Place,
  kind: 'run.started' | 'run.terminal',
  side: 'before' | 'after',
  position: bigint,
): Planted | undefined {
  const [row] = read(
    `SELECT position, revision, entry FROM sl_entry
      WHERE tenant = ? AND session = ? AND kind = ? AND position ${side === 'before' ? '<' : '>'} ?
      ORDER BY position ${side === 'before' ? 'DESC' : 'ASC'} LIMIT ?`,
    [scope.tenant, scope.session, kind, position],
    1,
  )
  return row === undefined ? undefined : plant(row)
}

function loadRun(place: Place, execution: string, from: bigint): EarlierRun | undefined {
  const { read, scope } = place
  const [at] = read(
    'SELECT position FROM sl_execution_idx WHERE tenant = ? AND execution = ? AND session = ? LIMIT ?',
    [scope.tenant, execution, scope.session],
    1,
  )
  const began = at === undefined ? from : big(at['position'])
  const started = began < from ? entryAt(place, began) : undefined
  if (started === undefined) return undefined
  const ended = BigInt(nearest(place, 'run.terminal', 'after', began)?.id ?? from)
  const grants = grantsAfter(read, scope, began, ended)
  const attempts = read(
    `SELECT position, revision, entry FROM sl_entry
      WHERE tenant = ? AND session = ? AND kind = 'run.attempt-started'
        AND position > ? AND position < ? ORDER BY position LIMIT ?`,
    [scope.tenant, scope.session, began, ended],
  ).map(row => attemptIn(execution, attemptRowOf(scope, plant(row, grants))))
  return { start: startOf(scope, started), attempts, rows: attempts.length + 1 }
}

/** The execution a control was asked of: the one that was going on at its entry. */
function loadControl(place: Place, intent: string): SessionControlOrigin | undefined {
  const position = BigInt(intent)
  const { operation } = (entryAt(place, position)?.data['progress'] ?? {}) as {
    operation?: SessionOperationId
  }
  if (operation === undefined) return undefined
  const started = nearest(place, 'run.started', 'before', position)
  const ended = nearest(place, 'run.terminal', 'before', position)
  const active = started !== undefined && BigInt(started.id) > BigInt(ended?.id ?? 0)
  return { operation, execution: active ? String(started.data['execution']) : null }
}

export type EarlierReads = Readonly<{
  startOf(execution: string): Start | undefined
  attemptsOf(run: RunId): readonly SessionAttemptRecord[] | undefined
  /** The attempts of every earlier Run this read is about: those it asked for, and those a live call or the judged command names. */
  attempts(): readonly SessionAttemptRecord[]
  controls(): readonly SessionControlOrigin[]
}>

const NOTHING: EarlierReads = {
  startOf: () => undefined,
  attemptsOf: () => undefined,
  attempts: () => [],
  controls: () => [],
}

export function earlierReads(
  place: Place,
  asked: WorkIndexInput,
  { held, named }: Readonly<{ held: EarlierRows; named: readonly AttemptId[] }>,
): EarlierReads {
  const { earlier } = asked
  if (earlier === null) return NOTHING
  const from = BigInt(earlier.from)
  const used = new Map<string, EarlierRun>()
  const runOf = (execution: string): EarlierRun | undefined => {
    const known = held.runs.get(execution)
    if (known !== undefined && !used.has(execution)) place.read.charge(known.rows)
    const run = used.get(execution) ?? known ?? loadRun(place, execution, from)
    if (run === undefined) return undefined
    used.set(execution, run)
    return hold(held.runs, execution, run)
  }
  const executionOf = (attempt: string): string | undefined => {
    for (const [execution, { attempts }] of held.runs)
      if (attempts.some(item => item.attempt === attempt)) return execution
    const { tenant, session } = place.scope
    const [at] = place.read(
      'SELECT position FROM sl_attempt_grant WHERE tenant = ? AND session = ? AND attempt = ? LIMIT ?',
      [tenant, session, attempt],
      1,
    )
    if (at === undefined || big(at['position']) >= from) return undefined
    const run = entryAt(place, big(at['position']))?.data['run']
    return asked.executions?.find(item => item.run === run)?.execution.execution
  }
  return {
    startOf: execution => runOf(execution)?.start,
    attemptsOf: run => [...used.values()].find(({ start }) => start.run === run)?.attempts,
    attempts() {
      for (const attempt of [...earlier.attempts, ...named]) {
        const execution = executionOf(attempt)
        if (execution !== undefined) runOf(execution)
      }
      return [...used.values()].flatMap(({ attempts }) => attempts)
    },
    controls: () =>
      earlier.controls.flatMap(intent => {
        const origin = held.controls.get(intent) ?? loadControl(place, intent)
        return origin === undefined ? [] : [hold(held.controls, intent, origin)]
      }),
  }
}
