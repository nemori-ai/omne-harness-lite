import type { ComputerSight } from '@omne-harness/computer-protocol'

/** How far a picture goes past the window it is of, in ten thousandths of its sides. */
export type PastWindow = NonNullable<Extract<ComputerSight, { kind: 'picture' }>['past']>
const WHOLE = 10_000

/** How much of the width of the picture the window takes. */
export const windowShare = (past: PastWindow | null): number =>
  past === null ? 1 : WHOLE / (WHOLE + past.left + past.right)

/** Where in the picture a place in the window is. */
export function inPicture(
  { x, y }: Readonly<{ x: number; y: number }>,
  past: PastWindow | null,
): Readonly<{ x: number; y: number }> {
  if (past === null) return { x, y }
  const along = (at: number, before: number, after: number) =>
    ((at + before) * WHOLE) / (WHOLE + before + after)
  return { x: along(x, past.left, past.right), y: along(y, past.top, past.bottom) }
}

export const samePast = (one: PastWindow | null, other: PastWindow | null): boolean =>
  one?.left === other?.left &&
  one?.top === other?.top &&
  one?.right === other?.right &&
  one?.bottom === other?.bottom
