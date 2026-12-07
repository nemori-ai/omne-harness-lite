import type { ReactNode } from 'react'

type Whose = Readonly<{ tenant: string; session: string }>

/** How to draw the loop of a session, when a module offers it: the side area then has a tab 环. */
export type SessionLoopSource = Readonly<{
  /** The whole line map; it tells which stop sent each session the run sent out, by the stop's title. */
  draw(
    input: Whose &
      Readonly<{ ended: boolean; onDispatched?: (sent: ReadonlyMap<string, string>) => void }>,
  ): ReactNode
  /** One row: the loop, where it stands or how it ended; it tells whether the session runs. */
  row(input: Whose & Readonly<{ onRunning?: (running: boolean) => void }>): ReactNode
}>
