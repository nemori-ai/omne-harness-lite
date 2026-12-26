import type { WindowPicture } from '@omne-harness/computer-contract'

/** `over`: no more of this window comes, because it is gone or the system ended it. */
export type LiveNews =
  | Readonly<{ kind: 'picture'; picture: WindowPicture }>
  | Readonly<{ kind: 'over' }>

/** The pictures of windows as they change, by the name the eyes have for each. */
export interface DesktopLive {
  listen(heard: (window: string, news: LiveNews) => void): void
  /** From now on, and the next one stands on its own; no wider than so many pixels. `withheld`: the system lets nobody see. */
  watch(window: string, pixels: number): Promise<'comes' | 'withheld' | 'gone'>
  unwatch(window: string): Promise<void>
  /** This picture and those before it were taken; so many at most are under way. */
  seen(window: string, picture: number): void
}
