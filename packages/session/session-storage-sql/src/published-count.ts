import type { JsonValue, SqlStorage } from '@omne-harness/sql-contract'
import { KeptEvents, type KeptEventsRead } from './kept-events.ts'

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

export class PublishedCounts {
  readonly #known = new Map<string, number>()
  readonly #events = new KeptEvents()

  get(session: string): number | undefined {
    return this.#known.get(session)
  }

  // `carried`: what the publication that moved the count to `published` carried back.
  confirm(session: string, published: number, carried?: JsonValue): void {
    const known = this.#known.get(session)
    if (known !== undefined && known > published) return
    this.#events.published(session, published, carried)
    this.#known.delete(session)
    this.#known.set(session, published)
    if (this.#known.size <= KEPT_SESSIONS) return
    const oldest = this.#known.keys().next().value
    if (oldest !== undefined) this.#known.delete(oldest)
  }

  events(session: string, execution: string, after: bigint): KeptEventsRead | null {
    return this.#events.read(session, execution, after, this.#known.get(session))
  }

  doubt(session: string): void {
    this.#known.delete(session)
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
