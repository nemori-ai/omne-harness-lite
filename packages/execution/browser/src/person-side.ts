import type { BrowserTabId, TabHold } from '@omne-harness/browser-contract'
import type { DriverPage, ScopeKey, Timers } from './backend.ts'
import { heardWith, type HeardBatch } from './batches.ts'
import type { FilePart, FileTaken, PersonBatch, QuestionAnswer } from './live.ts'
import type { PageWatch } from './page-watch.ts'
import { webAddress } from './outcomes.ts'
import { backWord, cutWord, heardWord, NOTHING_OWED, type Word } from './word.ts'
import {
  AGENT_HOLD,
  epochAfter,
  givenBackHold,
  keptHold,
  lapsing,
  lockedHold,
  operable,
  takenHold,
  unlockedHold,
  type HoldCard,
} from './hold.ts'

/** What a turn of the person came to: the scope whose agent it is, and under what name that agent is still to be told of
 * it; null when there is nothing to tell. Asked for again, it is the same name until it was heard. */
export type Turned = Readonly<{ scope: ScopeKey; notice: string | null }>
export type GivenBack =
  | Readonly<{ kind: 'returned' } & Turned>
  | Readonly<{ kind: 'ask'; token: string }>
  | Readonly<{ kind: 'card-waits' }>
  | 'not-found'

export type Lapse = Readonly<{ tab: BrowserTabId; token: string | null } & Turned>
export type OnLapse = (lapse: Lapse) => Promise<boolean>

export type PersonUse = 'done' | 'invalid' | 'not-found' | 'not-operating'

export type HeldTab = {
  readonly id: BrowserTabId
  readonly scope: ScopeKey
  readonly page: Pick<DriverPage, 'still' | 'halt' | 'attend' | 'use' | 'answer' | 'handFile'>
  readonly watch: PageWatch
  hold: TabHold
  epoch: number
  returnAfterMs: number | null
  personAt: number
  word: Word
  lapse: (() => void) | undefined
  attended: boolean
  batches: readonly HeardBatch[]
}

const now = () =>
  /* wall-clock: operation-timing -- How long nobody touched a tab. */ performance.now()

/** What the person does to a tab, and the time a tab may stay untouched. None of it waits in the queue of the tab: the
 * hold changes at once, and "stopped" is answered when nothing the agent sent is on its way. */
export class PersonSide<T extends HeldTab> {
  readonly #tabOf: (id: BrowserTabId) => T | undefined
  readonly #used: (tab: T) => void
  readonly #moved: (tab: T) => void
  readonly #timers: Timers
  readonly #retryMs: number
  #onLapse: OnLapse | undefined

  constructor(
    deps: Readonly<{
      tabOf: (id: BrowserTabId) => T | undefined
      used: (tab: T) => void
      moved: (tab: T) => void
      timers: Timers
      retryMs: number
    }>,
  ) {
    this.#tabOf = deps.tabOf
    this.#used = deps.used
    this.#moved = deps.moved
    this.#timers = deps.timers
    this.#retryMs = deps.retryMs
  }

  onLapse(listener: OnLapse): void {
    this.#onLapse = listener
  }

  move(tab: T, hold: TabHold): void {
    tab.epoch = epochAfter(tab.epoch, tab.hold, hold)
    tab.hold = hold
    tab.personAt = now()
    if (tab.attended && !operable(hold)) void this.#attend(tab, false)
    tab.watch.tell({ kind: 'held', hold })
    this.#count(tab)
    this.#moved(tab)
  }

  async #turnToPerson(tab: T): Promise<void> {
    await tab.page.still()
    if (operable(tab.hold) && !tab.attended) await this.#attend(tab, true)
  }

  #attend(tab: T, attended: boolean): Promise<void> {
    tab.attended = attended
    return tab.page.attend(attended).catch(() => undefined)
  }

  async take(id: BrowserTabId, returnAfterMs: number | null): Promise<Turned | 'not-found'> {
    const tab = this.#tabOf(id)
    if (tab === undefined) return 'not-found'
    const { hold, cut } = takenHold(tab.hold)
    tab.returnAfterMs = returnAfterMs
    this.move(tab, hold)
    if (cut) tab.word = cutWord(this.#named(tab, 'taken'))
    await this.#turnToPerson(tab)
    return { scope: tab.scope, notice: tab.word.owed }
  }

  async lock(id: BrowserTabId): Promise<Turned | 'not-found'> {
    const tab = this.#tabOf(id)
    if (tab === undefined) return 'not-found'
    const { hold, cut } = lockedHold(tab.hold)
    this.move(tab, hold)
    if (cut) {
      tab.word = cutWord(this.#named(tab, 'locked'))
      await tab.page.halt()
    }
    await tab.page.still()
    return { scope: tab.scope, notice: tab.word.owed }
  }

  async unlock(id: BrowserTabId): Promise<'unlocked' | 'not-found'> {
    const tab = this.#tabOf(id)
    if (tab === undefined) return 'not-found'
    this.move(tab, unlockedHold(tab.hold))
    await this.#turnToPerson(tab)
    return 'unlocked'
  }

  giveBack(id: BrowserTabId, card: HoldCard | null): GivenBack {
    const tab = this.#tabOf(id)
    if (tab === undefined) return 'not-found'
    const back = givenBackHold(tab.hold, card)
    if (back.kind === 'card-waits') return back
    this.move(tab, back.hold)
    if (back.kind === 'ask') return { kind: 'ask', token: back.token }
    if (back.used) this.#used(tab)
    if (back.used) tab.word = backWord(tab.word, this.#named(tab, 'returned'))
    return { kind: 'returned', scope: tab.scope, notice: tab.word.owed }
  }

  heard(id: BrowserTabId, notice: string, interrupted: boolean): void {
    const tab = this.#tabOf(id)
    if (tab !== undefined) tab.word = heardWord(tab.word, notice, interrupted)
  }

  #named(tab: T, what: 'taken' | 'locked' | 'returned'): string {
    return `${tab.id}/${String(tab.epoch)}/${what}`
  }

  /** Input of the person. What was sent again because nobody knew whether it arrived is not done twice. */
  async use(id: BrowserTabId, { by, number, inputs }: PersonBatch): Promise<PersonUse> {
    const tab = this.#operated(id)
    if (typeof tab === 'string') return tab
    if (inputs.some(input => input.act === 'visit' && !webAddress(input.url))) return 'invalid'
    const batches = heardWith(tab.batches, { by, number })
    if (batches === undefined) return 'done'
    tab.batches = batches
    await tab.page.use(inputs)
    return 'done'
  }

  async handFile(
    id: BrowserTabId,
    part: FilePart,
  ): Promise<Exclude<PersonUse, 'done'> | FileTaken> {
    const tab = this.#operated(id)
    return typeof tab === 'string' ? tab : tab.page.handFile(part)
  }

  async answer(id: BrowserTabId, ask: number, answer: QuestionAnswer | null): Promise<PersonUse> {
    const tab = this.#operated(id)
    if (typeof tab === 'string') return tab
    await tab.page.answer(ask, answer)
    return 'done'
  }

  #operated(id: BrowserTabId): T | 'not-found' | 'not-operating' {
    const tab = this.#tabOf(id)
    if (tab === undefined) return 'not-found'
    if (!operable(tab.hold) || !tab.attended) return 'not-operating'
    tab.personAt = now()
    return tab
  }

  drop(tab: T): void {
    this.#stopCounting(tab)
    tab.watch.end()
  }

  #stopCounting(tab: T): void {
    tab.lapse?.()
    tab.lapse = undefined
  }

  #count(tab: T, atLeastMs = 0): void {
    this.#stopCounting(tab)
    if (tab.returnAfterMs === null || !lapsing(tab.hold)) return
    const left = tab.personAt + tab.returnAfterMs - now()
    tab.lapse = this.#timers.after(Math.max(atLeastMs, left), () => {
      tab.lapse = undefined
      void this.#lapsed(tab)
    })
  }

  async #lapsed(tab: T): Promise<void> {
    if (this.#tabOf(tab.id) !== tab || tab.returnAfterMs === null || !lapsing(tab.hold)) return
    if (now() - tab.personAt < tab.returnAfterMs) return this.#count(tab)
    const { token } = tab.hold
    if (token !== null) return this.#cardLapsed(tab, token)
    this.#backTo(tab, backWord(tab.word, this.#named(tab, 'returned')))
    await this.#toldOfLapse(tab, token)
  }

  /** The card is closed first; while it cannot be, or the person comes just then, the tab stays with them. */
  async #cardLapsed(tab: T, token: string): Promise<void> {
    const { personAt } = tab
    const closed = await this.#toldOfLapse(tab, token)
    if (!lapsing(tab.hold) || tab.hold.token !== token) return
    if (!closed) this.#count(tab, this.#retryMs)
    else if (tab.personAt === personAt) this.#backTo(tab, NOTHING_OWED)
    else this.move(tab, keptHold(tab.hold))
  }

  #backTo(tab: T, word: Word): void {
    this.move(tab, AGENT_HOLD)
    this.#used(tab)
    tab.word = word
  }

  async #toldOfLapse(tab: T, token: string | null): Promise<boolean> {
    const notice = token === null ? tab.word.owed : null
    const told = this.#onLapse?.({ tab: tab.id, scope: tab.scope, token, notice })
    return (await told?.catch(() => false)) ?? false
  }
}
