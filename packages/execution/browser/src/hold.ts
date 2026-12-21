import type { TabHold } from '@omne-harness/execution-environment-contract'

export const AGENT_HOLD: TabHold = Object.freeze({ holder: 'agent' })

export type HoldGive = Readonly<{ kind: 'moved'; hold: TabHold }> | Readonly<{ kind: 'conflict' }>

export function givenHold(hold: TabHold, token: string): HoldGive {
  if (hold.holder === 'person' && hold.token !== null) return { kind: 'conflict' }
  return {
    kind: 'moved',
    hold:
      hold.holder === 'agent'
        ? { holder: 'person', window: 'hidden', why: 'card', token }
        : { ...hold, token },
  }
}

export type HoldRelease = Readonly<{ hold: TabHold; hide: boolean }>

export function releasedHold(hold: TabHold): HoldRelease {
  return { hold: AGENT_HOLD, hide: hold.holder === 'person' && hold.window === 'shown' }
}

export type HoldTakeBack =
  | Readonly<{ kind: 'moved'; hold: TabHold; hide: boolean }>
  | Readonly<{ kind: 'same' }>
  | Readonly<{ kind: 'conflict' }>

export function takenBackHold(hold: TabHold, token: string): HoldTakeBack {
  if (hold.holder === 'agent') return { kind: 'same' }
  if (hold.token !== token) return { kind: 'conflict' }
  return { kind: 'moved', ...releasedHold(hold) }
}

export type HoldShow = Readonly<{ held: TabHold; shown: TabHold }>

export function shownHold(hold: TabHold): HoldShow {
  const held: Extract<TabHold, { holder: 'person' }> =
    hold.holder === 'agent'
      ? { holder: 'person', window: 'hidden', why: 'person', token: null }
      : hold
  return { held, shown: { ...held, window: 'shown' } }
}

export type HoldHide = Readonly<{ hold: TabHold; hide: boolean }>

export function hiddenHold(hold: TabHold): HoldHide {
  if (hold.holder === 'person' && hold.window === 'shown')
    return { hold: { ...hold, window: 'hidden' }, hide: true }
  return { hold, hide: false }
}

export function personHiddenHold(hold: TabHold): TabHold {
  return hold.holder === 'person' ? { ...hold, window: 'hidden' } : hold
}

export type HoldCard = Readonly<{ token: string; waits: 'yes' | 'no' | 'unknown' }>

export type HoldGiveBack =
  | Readonly<{ kind: 'ask'; token: string }>
  | Readonly<{ kind: 'card-waits' }>
  | Readonly<{ kind: 'returned'; hold: TabHold; hide: boolean; used: boolean }>

export function givenBackHold(hold: TabHold, card: HoldCard | null): HoldGiveBack {
  if (hold.holder === 'person' && hold.token !== null) {
    if (card === null) return { kind: 'ask', token: hold.token }
    if (card.token !== hold.token || card.waits !== 'no') return { kind: 'card-waits' }
  }
  if (hold.holder === 'agent') return { kind: 'returned', hold, hide: false, used: false }
  return { kind: 'returned', ...releasedHold(hold), used: true }
}
