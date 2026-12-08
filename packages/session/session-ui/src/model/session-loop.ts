import type { ReactNode } from 'react'

type Whose = Readonly<{ tenant: string; session: string }>

/** The stop the person picked on the map, by its path, with its title and how it stands. */
export type PickedStop = Readonly<{
  path: readonly string[]
  title: string
  state: 'ahead' | 'walked' | 'doing' | 'waiting' | 'stopped'
}>

/** How to draw the loop of a session, when a module offers it: the side area then has a tab 环. */
export type SessionLoopSource = Readonly<{
  /** The whole line map; it tells which stop sent each session the run sent out, which stop the person picked, and at how many places the run waits for a call that may have sent an agent. */
  draw(
    input: Whose &
      Readonly<{
        ended: boolean
        onDispatched?: (sent: ReadonlyMap<string, string>) => void
        onSelect?: (picked: PickedStop | null) => void
        onAwaiting?: (count: number) => void
      }>,
  ): ReactNode
  /** One row: the loop, where it stands or how it ended; it tells whether the session runs. */
  row(input: Whose & Readonly<{ onRunning?: (running: boolean) => void }>): ReactNode
}>
