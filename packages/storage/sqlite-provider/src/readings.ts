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

/** How many domains have rows of their own: the ones used longest ago are added up under `EARLIER`. */
export const DOMAINS_APART = 512
export const EARLIER = '(earlier domains)'

type DomainTally = {
  commits: CommitTally | null
  queries: QueryTally | null
  readonly reads: Map<string, ReadTally>
  readonly participants: Map<string, ParticipantTally>
  readonly statements: Map<string, Map<string, StatementTally>>
}

const noReads = (): ReadTally => ({ read: 0, unavailable: 0, cancelled: 0, kept: 0 })
const noParticipants = (): ParticipantTally => ({ committed: 0, operations: 0, bytes: 0 })
const noQueries = (): QueryTally => ({ answered: 0, unknown: 0 })
const noCommits = (): CommitTally => ({
  committed: 0,
  operations: 0,
  recalled: 0,
  rolledBack: 0,
  unknown: 0,
  conflicted: 0,
  rejected: 0,
  bytes: 0,
})
const noStatements = (domain: string, owner: string, sql: string): StatementTally => ({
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
})

function add<T extends object>(to: T, from: Partial<T>): void {
  for (const [name, count] of Object.entries(from))
    if (typeof count === 'number') (to as Record<string, number>)[name]! += count
}

const noTallies = (): DomainTally => ({
  commits: null,
  queries: null,
  reads: new Map(),
  participants: new Map(),
  statements: new Map(),
})

function addStatement(
  to: DomainTally,
  domain: string,
  { owner, sql, ...counts }: Omit<StatementDelta, 'plan'>,
  plan: readonly string[] | null,
): void {
  const owned = slotOf(to.statements, owner, () => new Map())
  const tally = slotOf(owned, sql, () => noStatements(domain, owner, sql))
  add(tally, counts)
  if (plan !== null && tally.plan.length === 0) tally.plan = plan
}

function addAll<T extends object>(
  to: Map<string, T>,
  from: ReadonlyMap<string, T>,
  empty: () => T,
): void {
  for (const [key, tally] of from) add(slotOf(to, key, empty), tally)
}

function addDomain(to: DomainTally, from: DomainTally): void {
  if (from.commits !== null) add((to.commits ??= noCommits()), from.commits)
  if (from.queries !== null) add((to.queries ??= noQueries()), from.queries)
  addAll(to.reads, from.reads, noReads)
  addAll(to.participants, from.participants, noParticipants)
  for (const statements of from.statements.values())
    for (const tally of statements.values()) addStatement(to, EARLIER, tally, tally.plan)
}

const byName = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number =>
  a < b ? -1 : 1

/** What the provider counted at its own port since it was created: only ever growing, read by taking a copy. */
export class Readings {
  /** The one used last comes last. */
  readonly #domains = new Map<string, DomainTally>()
  #earlier: DomainTally | null = null

  #of(domain: string): DomainTally {
    const tally = this.#domains.get(domain) ?? noTallies()
    this.#domains.delete(domain)
    this.#domains.set(domain, tally)
    if (this.#domains.size > DOMAINS_APART) this.#foldOldest()
    return tally
  }

  #foldOldest(): void {
    for (const [domain, tally] of this.#domains) {
      this.#domains.delete(domain)
      addDomain((this.#earlier ??= noTallies()), tally)
      return
    }
  }

  /** `kept`: answered from what an earlier read of the domain answered, with no read of the store. */
  read(domain: string, handler: string, kind: ReadResult['kind'] | 'kept'): void {
    slotOf(this.#of(domain).reads, handler, noReads)[kind] += 1
  }

  /** One operation was answered. `staged` says it joined a write set: the commit is counted when the set settles. */
  commit(
    domain: string,
    commands: readonly CommandBytes[],
    bytes: number,
    result: CommitResultV2,
    staged: boolean = false,
  ): void {
    const of = this.#of(domain)
    const tally = (of.commits ??= noCommits())
    const slot = commitSlot(result)
    if (slot !== 'committed') {
      tally[slot] += 1
      return
    }
    tally.operations += 1
    tally.bytes += bytes
    if (!staged) tally.committed += 1
    for (const command of commands) {
      const each = slotOf(of.participants, command.participant, noParticipants)
      each.operations += 1
      each.bytes += command.bytes
      if (!staged) each.committed += 1
    }
  }

  /** A write set was committed: one commit of the domain and of each participant that ran in it. */
  settled(domain: string, participants: readonly string[], operations: number): void {
    if (operations === 0) return
    const of = this.#of(domain)
    ;(of.commits ??= noCommits()).committed += 1
    for (const participant of participants)
      slotOf(of.participants, participant, noParticipants).committed += 1
  }

  statements(domain: string, deltas: readonly StatementDelta[]): void {
    for (const delta of deltas) addStatement(this.#of(domain), domain, delta, delta.plan)
  }

  query(domain: string, kind: QueryResultV2['kind']): void {
    const tally = (this.#of(domain).queries ??= noQueries())
    tally[kind === 'unknown' ? 'unknown' : 'answered'] += 1
  }

  snapshot(): Omit<StorageReadings, 'syncs'> {
    const domains: (readonly [string, DomainTally])[] = [...this.#domains]
    if (this.#earlier !== null) domains.push([EARLIER, this.#earlier])
    domains.sort(byName)
    const statements = domains.flatMap(([, { statements: owners }]) =>
      [...owners]
        .sort(byName)
        .flatMap(([, owned]) => [...owned].sort(byName).map(([, tally]) => ({ ...tally }))),
    )
    return {
      reads: domains.flatMap(([domain, { reads }]) =>
        [...reads].sort(byName).map(([handler, { kept, ...counted }]): StorageReadCount => ({
          domain,
          handler,
          ...counted,
          ...(kept === 0 ? {} : { kept }),
        })),
      ),
      commits: domains.flatMap(([domain, { commits }]) =>
        commits === null ? [] : [{ domain, ...commits }],
      ),
      participants: domains.flatMap(([domain, { participants }]) =>
        [...participants].sort(byName).map(([participant, tally]) => ({
          domain,
          participant,
          ...tally,
        })),
      ),
      queries: domains.flatMap(([domain, { queries }]) =>
        queries === null ? [] : [{ domain, ...queries }],
      ),
      ...(statements.length === 0 ? {} : { statements }),
    }
  }
}
