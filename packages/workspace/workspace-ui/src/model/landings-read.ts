import type { WorkspaceLandingBody } from '@omne-harness/workspace-protocol'
import { oneAtATime } from './one-at-a-time.ts'
import { over, UNREAD, type Answered, type Reading } from './reading.ts'

export type ListedLandings = Readonly<{
  landings: readonly WorkspaceLandingBody[]
  next: number | null
}>
type ReadPage = (after: number | null) => Promise<Answered<ListedLandings>>

/** What landed in one instance, the latest first, as far as it was read. It is read by turns: what was asked for
 *  meanwhile is in the next turn, so that an answer that comes late never covers a later one. */
export class LandingsRead {
  now: Reading<ListedLandings> = UNREAD
  private isOld = true
  private isMoreWanted = false
  private readonly readPage: ReadPage
  private readonly turn: () => Promise<void>

  constructor(readPage: ReadPage, tell: () => void) {
    this.readPage = readPage
    this.turn = oneAtATime(async () => {
      const next = await this.next()
      if (next === null) return
      this.now = over(this.now, next)
      tell()
    })
  }

  /** All that was read, anew. */
  again(): Promise<void> {
    this.isOld = true
    return this.turn()
  }

  /** The page after what was read. */
  more(): Promise<void> {
    this.isMoreWanted = true
    return this.turn()
  }

  private async next(): Promise<Answered<ListedLandings> | null> {
    const { now, isOld, isMoreWanted } = this
    this.isOld = false
    this.isMoreWanted = false
    if (now.kind !== 'read') return this.from(null, 0)
    const { landings, next } = now.value
    if (isOld) return this.from(null, landings.length + (isMoreWanted ? 1 : 0))
    return isMoreWanted && next !== null ? this.from(now.value, 0) : null
  }

  /** From the latest on, or from what was read: a page at least, and until as many are there as are wanted. */
  private async from(
    read: ListedLandings | null,
    wanted: number,
  ): Promise<Answered<ListedLandings>> {
    const landings = [...(read?.landings ?? [])]
    let next = read?.next ?? null
    do {
      const page = await this.readPage(next)
      if (page.kind !== 'read') return page
      landings.push(...page.value.landings)
      next = page.value.next
    } while (next !== null && landings.length < wanted)
    return { kind: 'read', value: { landings, next }, behind: null }
  }
}
