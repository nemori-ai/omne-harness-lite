import type { ReactNode } from 'react'

/** How to draw the loop of a session, when a module offers it: the side area then has a tab 环. */
export type SessionLoopSource = Readonly<{
  draw(input: Readonly<{ tenant: string; session: string; ended: boolean }>): ReactNode
}>
