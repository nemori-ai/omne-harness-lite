type Shown = Readonly<{ name: string; places: readonly string[] }>
/** What somebody at the guest could have seen, and whether anything touched what is theirs. */
export type Seen = Readonly<{
  isBack: boolean
  shown: readonly Shown[]
  went: readonly string[]
  msInFront: Readonly<Record<string, number>>
  windowsMoved: number
  displaysMoved: readonly string[]
  copies: number
}>

/** An application may take the front for itself, and is out of it again before a person could tell. */
const A_MOMENT_MS = 100
/** The stop in the bar of menus is there for the person to see. */
const isStop = ({ name, places }: Shown): boolean =>
  name === 'omne' && places.every(place => place.startsWith('25: '))
/** Something was taken out of the hands of the person: the front, a key or the pointer, the clipboard, their windows. */
export const isInterrupted = ({ isBack, msInFront, windowsMoved, copies }: Seen): boolean =>
  isBack || copies > 0 || windowsMoved > 0 || Object.values(msInFront).some(ms => ms > A_MOMENT_MS)
/** That, or anything came up on their screen that they had not put there. */
export const isDisturbed = (seen: Seen): boolean => isInterrupted(seen) || !seen.shown.every(isStop)
