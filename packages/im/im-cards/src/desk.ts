import type { DeskOn, ShownCard, StoreRead } from '@omne-harness/im'
import { pressOf, type Press } from '@omne-harness/im-contract'
import { VOID } from './face.ts'
import type { Answer, Answered, Bindings, CardEnd, Cards, WaitingCard } from './ports.ts'
import { createShelf, read, type ShelfDeps } from './shelf.ts'

export type DeskDeps = ShelfDeps &
  Readonly<{
    bindings: Bindings
    cards: Cards
    timers: Readonly<{ after(delayMs: number, fire: () => void): () => void }>
  }>

const SAYS: Readonly<Record<Exclude<Answered['kind'], 'decided'>, string>> = {
  void: VOID,
  'not-them': '这张卡只认绑着的本人点。',
  'not-here': '这件事在这里定不了，请回应用里定。',
  unavailable: '这会儿交不上去，过一会儿再点一次。',
  unknown: '还不知道点上了没有。应用里看得到结果；没算上的话，再点一次也只算一次。',
}
const STRANGE = '这张卡我认不得了，请回应用里看。'
/** While something is shown, how often it is looked whether the person is still bound there. */
const LOOK_MS = 60_000
const AGAIN_MS = 5_000
const ASKS = 3

type Waiting = ReadonlyMap<string, WaitingCard>
const isCurrent = (shown: ShownCard, waiting: Waiting): boolean =>
  waiting.get(shown.card)?.revision === shown.revision

/** The cards of one tenant on one account, as the person there sees them. */
export function createDesk(deps: DeskDeps, tenant: string, on: DeskOn) {
  const { bindings, cards } = deps
  const { boundAs, signal, says } = on
  const shelf = createShelf(deps, tenant, on)

  /** null: it waits still, and only what waits was not told whole. */
  const endOf = async ({ card }: ShownCard, waiting: Waiting): Promise<CardEnd | null> =>
    read(await cards.end(tenant, card)) ?? (waiting.has(card) ? { kind: 'void' } : null)

  /** Brings what is shown there to what waits now. Answers whether it has to be looked at again by itself. */
  async function looks(): Promise<boolean> {
    const person = read(await bindings.accountOf(tenant, boundAs))
    const waits = person === null ? [] : read(await cards.waiting(tenant))
    const waiting: Waiting = new Map(waits.map(card => [card.card, card]))
    const kept = read(await shelf.all([...waiting.keys()]))
    for (const shown of kept) {
      if (signal.aborted) return false
      if (shown.state === 'ended') continue
      if (shown.person !== person) await shelf.ends(shown, 'let-go')
      else if (!isCurrent(shown, waiting)) {
        const end = await endOf(shown, waiting)
        if (end !== null) await shelf.ends(shown, end)
      }
    }
    if (person === null) return false
    const stands = kept.filter(({ isLetGo, person: whose }) => !isLetGo && whose === person)
    for (const card of waits) {
      if (signal.aborted) return false
      const there = stands.find(each => each.card === card.card && each.revision === card.revision)
      if (there === undefined || there.state === 'owed') await shelf.puts(card, person, there)
    }
    return waits.length > 0
  }

  let isOpen = true
  let isAsked = true
  let isRecalled = false
  let cancel = (): void => {}
  let working: Promise<void> | null = null
  async function works(): Promise<void> {
    while (isAsked && isOpen) {
      isAsked = false
      try {
        if (!isRecalled) await shelf.recalls()
        isRecalled = true
        if (await looks()) later(LOOK_MS)
      } catch (error) {
        // What was being put meanwhile may or may not be there.
        isRecalled = false
        deps.report(error)
        later(AGAIN_MS)
      }
    }
  }
  function worked(): void {
    working = null
    if (isAsked && isOpen) soon()
  }
  function soon(): void {
    isAsked = true
    cancel()
    if (isOpen) working ??= works().finally(worked)
  }
  function later(ms: number): void {
    cancel()
    if (isOpen) cancel = deps.timers.after(ms, soon)
  }

  async function answers(
    shown: ShownCard | null,
    { from, on: message }: Pick<Press, 'from' | 'on'>,
    answer: Answer,
  ): Promise<void> {
    if (shown === null) return says(from, STRANGE)
    const { card, revision, mark } = shown
    const who = { platform: boundAs, account: from }
    const given = { who, card, revision, answer, press: JSON.stringify([mark, answer]) }
    let answered = await cards.answer(tenant, given)
    for (let more = ASKS; answered.kind === 'unknown' && more > 0; more -= 1)
      answered = await cards.answer(tenant, given)
    if (answered.kind === 'decided' || answered.kind === 'void')
      await shelf.ends(shown, answered as CardEnd, message)
    if (answered.kind !== 'decided') says(from, SAYS[answered.kind])
    soon()
  }

  const unwatch = cards.watch(tenant, soon)
  soon()
  return {
    soon,
    asks: shelf.asks,
    async pressed(press: Press): Promise<void> {
      const value = pressOf(press.value)
      if (press.place.kind !== 'private' || value === null) return
      const shown = read(await shelf.find({ mark: value.mark }))
      await answers(shown, press, { kind: 'option', id: value.answer })
    },
    async replied(from: string, message: string, text: string): Promise<void> {
      const shown = read(await shelf.find({ message }))
      await answers(shown, { from, on: message }, { kind: 'words', text })
    },
    /** Whether a word hung on it can be an answer: where only a reminder stands, nothing is asked. */
    async isAsked(message: string): Promise<StoreRead<boolean>> {
      const found = await shelf.find({ message })
      return found.kind === 'read' ? { kind: 'read', value: found.value?.buttons === true } : found
    },
    async close(): Promise<void> {
      isOpen = false
      unwatch()
      cancel()
      await working
    },
  }
}
export type Desk = ReturnType<typeof createDesk>
