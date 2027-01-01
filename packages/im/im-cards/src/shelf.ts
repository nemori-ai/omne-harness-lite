import type { DeskOn, ImStore, PersonDesk, ShownCard, StoreRead } from '@omne-harness/im'
import {
  shownEventOf,
  shownStep,
  type CardFace,
  type SendAnswer,
  type ShownEvent,
} from '@omne-harness/im-contract'
import { endedFace, faceOf } from './face.ts'
import type { CardEnd, WaitingCard } from './ports.ts'

export type ShelfDeps = Readonly<{
  store: Pick<ImStore, 'card' | 'cards' | 'write'>
  mayLeave(): Promise<void>
  clock: Readonly<{ now(): string; wait(ms: number): Promise<void> }>
  mark(): string
  report(error: unknown): void
}>
const ASKS = 3
const LOST: SendAnswer = { kind: 'unknown', reason: 'threw' }

class Unread extends Error {
  constructor() {
    super('what is kept of the cards could not be read or written')
  }
}
export const read = <T>(answer: StoreRead<T>): T => {
  if (answer.kind !== 'read') throw new Unread()
  return answer.value
}

/** What was put before the person on one account: written down before it goes, and never put twice. */
export function createShelf(deps: ShelfDeps, tenant: string, on: DeskOn) {
  const { store, clock, mark } = deps
  const { provider, signal } = on
  const { account, options, keys } = on.use
  const access = { account, options, keys, signal }

  /** The words are kept no longer than the card can still be answered there. */
  async function keeps(given: ShownCard): Promise<ShownCard> {
    const card = given.state === 'ended' ? { ...given, text: '' } : given
    const answer = await store.write(tenant, { card })
    if (answer.kind !== 'committed') throw new Unread()
    return card
  }
  const find = (by: Parameters<ImStore['card']>[2]) => store.card(tenant, account, by)
  const all = (ofThese: readonly string[]) => store.cards(tenant, account, ofThese)

  /** `pressed`: the message somebody just answered on, so it is there whatever is known of it. */
  async function ends(given: ShownCard, end: CardEnd | 'let-go', pressed?: string): Promise<void> {
    const shown = read(await find({ mark: given.mark })) ?? given
    const message = pressed ?? shown.message
    const { state, does } = shownStep(pressed === undefined ? shown.state : 'shown', 'closed')
    await keeps({ ...shown, state, message, isLetGo: end === 'let-go' })
    if (does !== 'wipe' || !shown.buttons || message === null) return
    const input = { ...access, message, face: endedFace(shown.text, end) }
    // It stands as it did where this fails, and a press on it finds that it is over.
    await provider.recard?.(input).catch(deps.report)
  }

  async function gives(id: string, person: string, face: CardFace): Promise<SendAnswer> {
    const input = { ...access, id }
    return face.buttons.length > 0 && provider.card !== undefined
      ? provider.card({ ...input, person, face })
      : provider.send({ ...input, to: { place: null, person, topic: null }, text: face.text })
  }
  /** `before`: the same card, known not to have gone. */
  async function puts(waiting: WaitingCard, person: string, before?: ShownCard): Promise<void> {
    const { card, revision } = waiting
    const mine = before?.mark ?? mark()
    const face = faceOf(waiting, mine, provider.about)
    const written = await keeps({
      mark: mine,
      account,
      card,
      revision,
      person,
      buttons: face.buttons.length > 0,
      state: 'putting',
      isLetGo: false,
      message: null,
      text: face.text,
      at: clock.now(),
    })
    const isLetOut = await deps.mayLeave().then(
      () => true,
      () => false,
    )
    if (!isLetOut) return settles(written, 'not-gone', null)
    let answer = await gives(mine, person, face).catch(() => LOST)
    for (let more = ASKS; answer.kind === 'too-soon' && more > 0 && !signal.aborted; more -= 1) {
      await clock.wait(answer.afterMs)
      answer = await gives(mine, person, face).catch(() => LOST)
    }
    await settles(written, shownEventOf(answer), answer.kind === 'sent' ? answer.id : null)
  }

  async function settles(shown: ShownCard, event: ShownEvent, message: string | null) {
    // It may have been pressed, and be over, before the platform said that it is there.
    const latest = read(await find({ mark: shown.mark })) ?? shown
    const { state, does } = shownStep(latest.state, event)
    const now = await keeps({ ...latest, state, message: message ?? latest.message })
    if (does !== 'look') return
    const { mark: id, person, text, at } = now
    const to = { place: null, person, topic: null }
    const found = await provider
      .find({ ...access, id, to, text, since: at, byText: false })
      .catch(() => ({ kind: 'cannot' }) as const)
    if (found.kind === 'found') await settles(now, 'sent', found.id)
  }
  /** What was being put when the process fell may be there: it is looked for, and never put again. */
  async function recalls(): Promise<void> {
    for (const shown of read(await all([])))
      if (shown.state === 'putting') await settles(shown, 'fell', null)
  }

  async function asks(): ReturnType<PersonDesk['asks']> {
    const found = await all([])
    if (found.kind !== 'read') return found
    const asked = found.value.filter(({ buttons }) => buttons)
    return { kind: 'read', value: asked.flatMap(({ message }) => message ?? []) }
  }
  return { find, all, ends, puts, recalls, asks }
}
