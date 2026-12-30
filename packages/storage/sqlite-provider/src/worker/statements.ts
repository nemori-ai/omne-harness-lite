import type { DatabaseSync, StatementSync } from 'node:sqlite'
import { performance } from 'node:perf_hooks'

export type StatementDelta = Readonly<{
  owner: string
  sql: string
  executed: number
  micros: number
  rows: number
  changes: number
  fullscanSteps: number
  vmSteps: number
  writtenBytes: number
  plan: readonly string[] | null
}>

type Tally = {
  executed: number
  micros: number
  rows: number
  changes: number
  fullscanSteps: number
  vmSteps: number
  writtenBytes: number
  plan: readonly string[] | null
}

type Counts = Readonly<{ rows: number; changes: number; bound: number }>

export function boundBytes(values: readonly unknown[]): number {
  let bytes = 0
  for (const value of values)
    if (typeof value === 'string') bytes += Buffer.byteLength(value, 'utf8')
    else if (value instanceof Uint8Array) bytes += value.byteLength
    else if (typeof value === 'number' || typeof value === 'bigint') bytes += 8
  return bytes
}

const SEPARATOR = '\u0000'

type StepCounter = 'fullscanStep' | 'vmStep'
type Counting = StatementSync & Readonly<{ stat(name: StepCounter): number; resetStats(): void }>

const counting = (statement: StatementSync): statement is Counting =>
  'stat' in statement && 'resetStats' in statement

function planOf(db: DatabaseSync, sql: string): readonly string[] {
  try {
    return db
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all()
      .map(row => String((row as { detail?: unknown }).detail))
  } catch (error) {
    return [`no plan: ${(error as Error).message}`]
  }
}

export class StatementTally {
  private readonly seen = new Set<string>()
  private readonly pending = new Map<string, Tally>()

  measure<T>(
    db: DatabaseSync,
    owner: string,
    sql: string,
    statement: StatementSync,
    run: () => T,
    counts: (result: T) => Counts,
  ): T {
    const key = `${owner}${SEPARATOR}${sql}`
    const steps = counting(statement) ? statement : null
    steps?.resetStats()
    const started =
      /* wall-clock: operation-timing -- how long one statement ran */ performance.now()
    const result = run()
    const ended = /* wall-clock: operation-timing -- how long one statement ran */ performance.now()
    const micros = Math.round((ended - started) * 1000)
    const { rows, changes, bound } = counts(result)
    let tally = this.pending.get(key)
    if (tally === undefined) {
      const plan = this.seen.has(key) ? null : planOf(db, sql)
      this.seen.add(key)
      tally = {
        executed: 0,
        micros: 0,
        rows: 0,
        changes: 0,
        fullscanSteps: 0,
        vmSteps: 0,
        writtenBytes: 0,
        plan,
      }
      this.pending.set(key, tally)
    }
    tally.executed += 1
    tally.micros += micros
    tally.rows += rows
    tally.changes += changes
    if (changes > 0) tally.writtenBytes += bound
    tally.fullscanSteps += steps?.stat('fullscanStep') ?? 0
    tally.vmSteps += steps?.stat('vmStep') ?? 0
    return result
  }

  drain(): readonly StatementDelta[] {
    const out = [...this.pending].map(([key, tally]): StatementDelta => {
      const at = key.indexOf(SEPARATOR)
      return { owner: key.slice(0, at), sql: key.slice(at + 1), ...tally }
    })
    this.pending.clear()
    return out
  }
}

const tallies = new WeakMap<object, StatementTally>()

/** The tally of one connection, by the environment it runs in: connections on one thread are counted apart. */
export function tallyOf(env: object): StatementTally {
  const known = tallies.get(env)
  if (known !== undefined) return known
  const made = new StatementTally()
  tallies.set(env, made)
  return made
}
