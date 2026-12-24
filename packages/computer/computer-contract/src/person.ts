/** A window an agent has or looks at, as the person sees it in omne. `window` and `app` are names of the holder, to act by. */
export type PersonWindow = Readonly<{
  window: string
  scope: string
  app: Readonly<{ run: string; name: string; locked: boolean }>
  title: string
  hold: PersonHoldView
}>
/** `asked`: the agent asked for it on a card, that waits still. */
export type PersonHoldView =
  | Readonly<{ holder: 'agent'; locked: boolean }>
  | Readonly<{ holder: 'person'; locked: boolean; operating: boolean; asked: boolean }>
/** `locked`: the person stopped everything, from the menu bar. */
export type PersonDesktop = Readonly<{ locked: boolean; windows: readonly PersonWindow[] }>

/** What one locks or lets go: a window, or an application with all of its windows. */
export type LockAt = Readonly<{ window: string }> | Readonly<{ app: string }>
/** The card a window was given with, and how its person answered it by giving the window back. */
export type HandedBack = Readonly<{ token: string; did: 'done' | 'cannot' }>
