import type {
  CommitResultV2,
  QueryResultV2,
  ReadResult,
  StorageCommitCount,
  StorageReadCount,
  StorageReadings,
  StorageStatementCount,
} from '@omne-harness/sql-contract'
import type { StatementDelta } from './worker/statements.ts'

type ReadTally = { read: number; unavailable: number; cancelled: number; kept: number }
type CommitTally = { -readonly [K in Exclude<keyof StorageCommitCount, 'domain'>]-?: number }
type QueryTally = { answered: number; unknown: number }
type ParticipantTally = { committed: number; operations: number; bytes: number }
type StatementTally = {
  -readonly [K in keyof StorageStatementCount]-?: Exclude<StorageStatementCount[K], undefined>
}
export type CommandBytes = Readonly<{ participant: string; bytes: number }>

const SEPARATOR = '\u0000'

const commitSlot = (result: CommitResultV2): keyof Omit<CommitTally, 'bytes'> => {
  switch (result.kind) {
    case 'committed':
      return result.recalled ? 'recalled' : 'committed'
    case 'rolled_back':
      return result.recalled ? 'recalled' : 'rolledBack'
    case 'unknown':
      return 'unknown'
    case 'identity_conflict':
      return 'conflicted'
    case 'rejected_before_accept':
      return 'rejected'
  }
}

function slotOf<T>(slots: Map<string, T>, key: string, empty: () => T): T {
  const found = slots.get(key)
  if (found !== undefined) return found
  const made = empty()
  slots.set(key, made)
  return made
}

const byKey = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number =>
  a < b ? -1 : 1

/** What the provider counted at its own port since it was created: only ever growing, read by taking a copy. */
export class Readings {
  readonly #reads = new Map<string, ReadTally>()
  readonly #commits = new Map<string, CommitTally>()
  readonly #participants = new Map<string, ParticipantTally>()
  readonly #queries = new Map<string, QueryTally>()
  readonly #statements = new Map<string, StatementTally>()

  /** `kept`: answered from what an earlier read of the domain answered, with no read of the store. */
  read(domain: string, handler: string, kind: ReadResult['kind'] | 'kept'): void {
    const tally = slotOf(this.#reads, `${domain}${SEPARATOR}${handler}`, () => ({
      read: 0,
      unavailable: 0,
      cancelled: 0,
      kept: 0,
    }))
    tally[kind] += 1
  }

  #commitsOf(domain: string): CommitTally {
    return slotOf(this.#commits, domain, () => ({
      committed: 0,
      operations: 0,
      recalled: 0,
      rolledBack: 0,
      unknown: 0,
      conflicted: 0,
      rejected: 0,
      bytes: 0,
    }))
  }

  #participantOf(domain: string, participant: string): ParticipantTally {
    return slotOf(this.#participants, `${domain}${SEPARATOR}${participant}`, () => ({
      committed: 0,
      operations: 0,
      bytes: 0,
    }))
  }

  /** One operation was answered. `staged` says it joined a write set: the commit is counted when the set settles. */
  commit(
    domain: string,
    commands: readonly CommandBytes[],
    bytes: number,
    result: CommitResultV2,
    staged: boolean = false,
  ): void {
    const tally = this.#commitsOf(domain)
    const slot = commitSlot(result)
    if (slot !== 'committed') {
      tally[slot] += 1
      return
    }
    tally.operations += 1
    tally.bytes += bytes
    if (!staged) tally.committed += 1
    for (const command of commands) {
      const each = this.#participantOf(domain, command.participant)
      each.operations += 1
      each.bytes += command.bytes
      if (!staged) each.committed += 1
    }
  }

  /** A write set was committed: one commit of the domain and of each participant that ran in it. */
  settled(domain: string, participants: readonly string[], operations: number): void {
    if (operations === 0) return
    this.#commitsOf(domain).committed += 1
    for (const participant of participants) this.#participantOf(domain, participant).committed += 1
  }

  statements(domain: string, deltas: readonly StatementDelta[]): void {
    for (const { owner, sql, plan, ...delta } of deltas) {
      const tally = slotOf(
        this.#statements,
        `${domain}${SEPARATOR}${owner}${SEPARATOR}${sql}`,
        (): StatementTally => ({
          domain,
          owner,
          sql,
          executed: 0,
          micros: 0,
          rows: 0,
          changes: 0,
          fullscanSteps: 0,
          vmSteps: 0,
          writtenBytes: 0,
          plan: [],
        }),
      )
      tally.executed += delta.executed
      tally.micros += delta.micros
      tally.rows += delta.rows
      tally.changes += delta.changes
      tally.fullscanSteps += delta.fullscanSteps
      tally.vmSteps += delta.vmSteps
      tally.writtenBytes += delta.writtenBytes
      if (plan !== null && tally.plan.length === 0) tally.plan = plan
    }
  }

  query(domain: string, kind: QueryResultV2['kind']): void {
    const tally = slotOf(this.#queries, domain, () => ({ answered: 0, unknown: 0 }))
    tally[kind === 'unknown' ? 'unknown' : 'answered'] += 1
  }

  snapshot(): Omit<StorageReadings, 'syncs'> {
    const pair = (key: string): readonly [string, string] => {
      const at = key.indexOf(SEPARATOR)
      return [key.slice(0, at), key.slice(at + 1)]
    }
    return {
      reads: [...this.#reads].sort(byKey).map(([key, tally]): StorageReadCount => {
        const [domain, handler] = pair(key)
        const { kept, ...counted } = tally
        return { domain, handler, ...counted, ...(kept === 0 ? {} : { kept }) }
      }),
      commits: [...this.#commits].sort(byKey).map(([domain, tally]) => ({ domain, ...tally })),
      participants: [...this.#participants].sort(byKey).map(([key, tally]) => {
        const [domain, participant] = pair(key)
        return { domain, participant, ...tally }
      }),
      queries: [...this.#queries].sort(byKey).map(([domain, tally]) => ({ domain, ...tally })),
      ...(this.#statements.size === 0
        ? {}
        : { statements: [...this.#statements].sort(byKey).map(([, tally]) => ({ ...tally })) }),
    }
  }
}
