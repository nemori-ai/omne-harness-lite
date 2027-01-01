import type { StorageWriterCount } from '@omne-harness/sql-contract'
import { EARLIER } from './readings.ts'

/** Moves an entry behind all others: the ones used longest ago come first. */
export function touch<V>(kept: Map<string, V>, domain: string, value: V): void {
  kept.delete(domain)
  kept.set(domain, value)
}

/** Lets go of the entries used longest ago until `most` are left. One in use stays, whatever the number. */
export function letGoOfOldest<V>(
  kept: Map<string, V>,
  most: number,
  inUse: (domain: string) => boolean,
  gone: (value: V) => void = () => undefined,
): void {
  if (kept.size <= most) return
  for (const [domain, value] of kept) {
    if (inUse(domain)) continue
    kept.delete(domain)
    gone(value)
    if (kept.size <= most) return
  }
}

type Counts = { -readonly [K in Exclude<keyof StorageWriterCount, 'domain'>]: number }

const none = (): Counts => ({ opened: 0, yielded: 0, idled: 0, marked: 0 })

/** How often the writer of each domain was started and why it left. Rows let go of are added up under `EARLIER`. */
export class WriterCounts {
  readonly #apart = new Map<string, Counts>()
  readonly #most: number
  readonly #inUse: (domain: string) => boolean
  #earlier: Counts | null = null

  constructor(most: number, inUse: (domain: string) => boolean) {
    this.#most = most
    this.#inUse = inUse
  }

  count(domain: string, what: keyof Counts): void {
    const counts = this.#apart.get(domain) ?? none()
    counts[what] += 1
    touch(this.#apart, domain, counts)
    letGoOfOldest(this.#apart, this.#most, this.#inUse, gone => {
      const earlier = (this.#earlier ??= none())
      for (const name of Object.keys(gone) as (keyof Counts)[]) earlier[name] += gone[name]
    })
  }

  opened(domain: string): number {
    return this.#apart.get(domain)?.opened ?? 0
  }

  rows(): StorageWriterCount[] {
    const rows = [...this.#apart].map(([domain, counts]) => ({ domain, ...counts }))
    if (this.#earlier !== null) rows.push({ domain: EARLIER, ...this.#earlier })
    return rows.sort((left, right) => (left.domain < right.domain ? -1 : 1))
  }
}
