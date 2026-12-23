import { barredHold, type TabHold } from '@omne-harness/browser-contract/hold'

type Held = Extract<TabHold, { holder: 'person' }>

export const AGENT_HOLD: TabHold = Object.freeze({ holder: 'agent', locked: false })

export const operable = (hold: TabHold): boolean =>
  hold.holder === 'person' && hold.operating && !hold.locked

/** Each time the tab leaves the agent it counts one more: a turn begun under another count is over for good. */
export const epochAfter = (epoch: number, from: TabHold, to: TabHold): number =>
  barredHold(to) && !barredHold(from) ? epoch + 1 : epoch

/** Whether a turn of the agent still has the tab: one that was cut off never goes on, not even once the tab is back. */
export const inHand = (
  tab: Readonly<{ hold: TabHold; epoch: number; turnEpoch: number }>,
): boolean => !barredHold(tab.hold) && tab.turnEpoch === tab.epoch

export type HoldMove = Readonly<{ kind: 'moved'; hold: TabHold }> | Readonly<{ kind: 'conflict' }>

/** The agent gives the tab for a card. A lock stays on: else a hand-off would take it off. */
export function givenHold(hold: TabHold, token: string): HoldMove {
  if (hold.holder === 'person' && hold.token !== null) return { kind: 'conflict' }
  return {
    kind: 'moved',
    hold:
      hold.holder === 'agent'
        ? { holder: 'person', locked: hold.locked, operating: false, why: 'card', token }
        : { ...hold, token },
  }
}

/** The agent takes the tab back: the card was answered, or it is dead. A dead card takes no lock off, and a tab the
 * person took themselves stays theirs without it. */
export function takenBackHold(
  hold: TabHold,
  { token, answered }: Readonly<{ token: string; answered: boolean }>,
): HoldMove | Readonly<{ kind: 'same' }> {
  if (hold.holder === 'agent') return { kind: 'same' }
  if (hold.token !== token || (hold.locked && !answered)) return { kind: 'conflict' }
  if (hold.why === 'person' && !answered) return { kind: 'moved', hold: { ...hold, token: null } }
  return { kind: 'moved', hold: { holder: 'agent', locked: hold.locked } }
}

/** What the person did, and whether it cut the agent off: then the agent is told. */
export type HoldTurn = Readonly<{ hold: TabHold; cut: boolean }>

export function takenHold(hold: TabHold): HoldTurn {
  if (hold.holder === 'person')
    return { hold: { ...hold, operating: true, locked: false }, cut: false }
  return {
    hold: { holder: 'person', locked: false, operating: true, why: 'person', token: null },
    cut: true,
  }
}

export const lockedHold = (hold: TabHold): HoldTurn => ({
  hold: { ...hold, locked: true },
  cut: !barredHold(hold),
})

export const unlockedHold = (hold: TabHold): TabHold => ({ ...hold, locked: false })

export type HoldCard = Readonly<{ token: string; waits: 'yes' | 'no' | 'unknown' }>

export type HoldGiveBack =
  | Readonly<{ kind: 'ask'; token: string; hold: TabHold }>
  | Readonly<{ kind: 'card-waits' }>
  | Readonly<{ kind: 'returned'; hold: TabHold; used: boolean }>

/** The person gives the tab back. With a card on it, the card is asked about first: giving back is its answer. */
export function givenBackHold(hold: TabHold, card: HoldCard | null): HoldGiveBack {
  if (hold.holder === 'agent') return { kind: 'returned', hold: unlockedHold(hold), used: false }
  if (hold.token !== null) {
    if (card === null) return { kind: 'ask', token: hold.token, hold: restedHold(hold) }
    if (card.token !== hold.token || card.waits !== 'no') return { kind: 'card-waits' }
  }
  return { kind: 'returned', hold: AGENT_HOLD, used: true }
}

const restedHold = (hold: Held): TabHold => ({ ...hold, operating: false, locked: false })

/** Whether the time nobody touched the tab counts: a lock stops it. */
export const lapsing = (hold: TabHold): hold is Held => hold.holder === 'person' && !hold.locked
