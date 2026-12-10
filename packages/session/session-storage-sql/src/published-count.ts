import type { JsonValue, SqlStorage } from '@omne-harness/sql-contract'
import type { PublicationCarried } from './work-cache.ts'
import { keptAfter, readKept, type KeptEventsRead, type KeptExecutions } from './kept-events.ts'

const KEPT_SESSIONS = 4_096

export type PublishedCountPlan =
  | Readonly<{ kind: 'known'; published: number }>
  | Readonly<{ kind: 'read' }>

export function planPublishedCount(
  known: number | undefined,
  undecided: boolean,
): PublishedCountPlan {
  return known === undefined || undecided ? { kind: 'read' } : { kind: 'known', published: known }
}

type Known = Readonly<{ published: number; executions: KeptExecutions; doubted: boolean }>

const eventsOf = (carried: string | undefined): JsonValue | undefined =>
  carried === undefined ? undefined : (JSON.parse(carried) as PublicationCarried).events

export class PublishedCounts {
  readonly #known = new Map<string, Known>()

  get(session: string): number | undefined {
    return this.#counted(session)?.published
  }

  // `carried`: what the publication that moved the count to `published` carried back.
  confirm(session: string, published: number, carried?: string): void {
    const known = this.#known.get(session)
    if (known?.doubted === false && known.published > published) return
    const events = eventsOf(carried)
    const follows = known?.published === (events === undefined ? published : published - 1)
    const executions = follows ? known.executions : new Map()
    this.#known.delete(session)
    this.#known.set(session, {
      published,
      executions: events === undefined ? executions : keptAfter(executions, events),
      doubted: false,
    })
    if (this.#known.size <= KEPT_SESSIONS) return
    const oldest = this.#known.keys().next().value
    if (oldest !== undefined) this.#known.delete(oldest)
  }

  events(session: string, execution: string, after: bigint): KeptEventsRead | null {
    const known = this.#counted(session)
    return known === undefined ? null : readKept(known.executions, execution, after)
  }

  // Unknown whether the count moved: what it kept answers again once the count reads back unchanged.
  doubt(session: string): void {
    const known = this.#known.get(session)
    if (known !== undefined) this.#known.set(session, { ...known, doubted: true })
  }

  #counted(session: string): Known | undefined {
    const known = this.#known.get(session)
    return known?.doubted === false ? known : undefined
  }
}

const counts = new WeakMap<object, PublishedCounts>()

export function publishedCountsOf(storage: SqlStorage): PublishedCounts {
  const store = storage.database
  let found = counts.get(store)
  if (found === undefined) {
    found = new PublishedCounts()
    counts.set(store, found)
  }
  return found
}
