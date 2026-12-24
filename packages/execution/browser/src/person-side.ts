import {
  dueAt,
  operable,
  stepHandover,
  type Hold,
  type Handover,
  type HandoverEffect,
  type HandoverEvent,
  type Reply,
} from '@omne-harness/handover'
import type { BrowserTabId } from '@omne-harness/browser-contract'
import type { DriverPage, ScopeKey, Timers } from './backend.ts'
import { heardWith, type HeardBatch } from './batches.ts'
import type { FilePart, FileTaken, PersonBatch, QuestionAnswer } from './live.ts'
import type { PageWatch } from './page-watch.ts'
import { webAddress } from './outcomes.ts'

/** What a turn of the person came to: the scope whose agent it is, and under what name that agent is still to be told of
 * it; null when there is nothing to tell. Asked for again, it is the same name until it was heard. */
export type Turned = Readonly<{ scope: ScopeKey; notice: string | null }>
export type GivenBack = Turned & Readonly<{ reply: Reply | null }>

export type Lapse = Readonly<{ tab: BrowserTabId; token: string | null } & Turned>
export type OnLapse = (lapse: Lapse) => Promise<boolean>

export type PersonUse = 'done' | 'invalid' | 'not-found' | 'not-operating'

export type HeldTab = {
  readonly id: BrowserTabId
  readonly scope: ScopeKey
  readonly page: Pick<DriverPage, 'still' | 'halt' | 'attend' | 'use' | 'answer' | 'handFile'>
  readonly watch: PageWatch
  side: Handover
  lapse: (() => void) | undefined
  attended: boolean
  batches: readonly HeardBatch[]
}

const isRefused = (effects: readonly HandoverEffect[]) =>
  effects.some(({ do: what }) => what === 'refuse')
const same = (one: Hold, other: Hold) => JSON.stringify(one) === JSON.stringify(other)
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

  begin(tab: T): void {
    tab.watch.tell({ kind: 'held', hold: tab.side.hold })
    this.#count(tab)
    this.#moved(tab)
  }

  turn(tab: T, event: HandoverEvent): readonly HandoverEffect[] {
    const { hold } = tab.side
    const { state, effects } = stepHandover(tab.side, event)
    tab.side = state
    if (tab.attended && !operable(state.hold)) void this.#attend(tab, false)
    this.#count(tab)
    if (!same(hold, state.hold)) {
      tab.watch.tell({ kind: 'held', hold: state.hold })
      this.#moved(tab)
    }
    for (const effect of effects) if (effect.do === 'close') void this.#close(tab, effect.token)
    return effects
  }

  async #turnToPerson(tab: T): Promise<void> {
    await tab.page.still()
    if (operable(tab.side.hold) && !tab.attended) await this.#attend(tab, true)
  }

  #attend(tab: T, attended: boolean): Promise<void> {
    tab.attended = attended
    return tab.page.attend(attended).catch(() => undefined)
  }

  ask(tab: T, token: string, returnAfterMs: number | null): boolean {
    return isRefused(this.turn(tab, { kind: 'ask', token, returnAfterMs, now: now() }))
  }
  /** The agent wakes with the answer of its card, or without one; true where it is not to have the tab. */
  wake(tab: T, token: string, answered: boolean): boolean {
    return isRefused(this.turn(tab, { kind: 'wake', token, answered, now: now() }))
  }

  async take(id: BrowserTabId, returnAfterMs: number | null): Promise<Turned | 'not-found'> {
    const tab = this.#tabOf(id)
    if (tab === undefined) return 'not-found'
    this.turn(tab, { kind: 'take', returnAfterMs, now: now() })
    await this.#turnToPerson(tab)
    return this.#told(tab)
  }

  async lock(id: BrowserTabId): Promise<Turned | 'not-found'> {
    const tab = this.#tabOf(id)
    if (tab === undefined) return 'not-found'
    if (this.turn(tab, { kind: 'lock', now: now() }).length > 0) await tab.page.halt()
    await tab.page.still()
    return this.#told(tab)
  }

  async unlock(id: BrowserTabId): Promise<'unlocked' | 'not-found'> {
    const tab = this.#tabOf(id)
    if (tab === undefined) return 'not-found'
    this.turn(tab, { kind: 'unlock', now: now() })
    await this.#turnToPerson(tab)
    return 'unlocked'
  }

  giveBack(id: BrowserTabId, did: Reply['did']): GivenBack | 'not-found' {
    const tab = this.#tabOf(id)
    if (tab === undefined) return 'not-found'
    if (tab.side.hold.holder === 'person') this.#used(tab)
    this.turn(tab, { kind: 'give-back', did, now: now() })
    return { ...this.#told(tab), reply: tab.side.reply }
  }
  replied(id: BrowserTabId, token: string, heard: boolean): Turned | 'not-found' {
    const tab = this.#tabOf(id)
    if (tab === undefined) return 'not-found'
    this.turn(tab, { kind: 'replied', token, heard })
    return this.#told(tab)
  }

  heard(id: BrowserTabId, notice: string, interrupted: boolean): void {
    const tab = this.#tabOf(id)
    const { owed } = tab?.side ?? {}
    if (tab !== undefined && owed && this.#told(tab).notice === notice)
      this.turn(tab, { kind: 'heard', number: owed.number, interrupted })
  }

  #told(tab: T): Turned {
    const { owed } = tab.side
    const notice = owed && `${tab.id}/${String(owed.number)}/${owed.what}`
    return { scope: tab.scope, notice }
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
    if (!operable(tab.side.hold) || !tab.attended) return 'not-operating'
    this.turn(tab, { kind: 'touch', now: now() })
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

  #count(tab: T): void {
    this.#stopCounting(tab)
    const at = dueAt(tab.side)
    if (at === null) return
    tab.lapse = this.#timers.after(Math.max(0, at - now()), () => {
      tab.lapse = undefined
      void this.#lapsed(tab)
    })
  }

  async #lapsed(tab: T): Promise<void> {
    if (this.#tabOf(tab.id) !== tab) return
    this.turn(tab, { kind: 'due', now: now() })
    if (tab.side.hold.holder === 'person') return
    this.#used(tab)
    await this.#toldOfLapse(tab, null)
  }

  async #close(tab: T, token: string): Promise<void> {
    const well = await this.#toldOfLapse(tab, token)
    this.turn(tab, { kind: 'closed', token, well, now: now(), againMs: this.#retryMs })
    if (tab.side.hold.holder === 'agent') this.#used(tab)
  }

  async #toldOfLapse(tab: T, token: string | null): Promise<boolean> {
    const { scope, notice } = this.#told(tab)
    const lapse = { tab: tab.id, scope, token, notice: token === null ? notice : null }
    return (await this.#onLapse?.(lapse)?.catch(() => false)) ?? false
  }
}
