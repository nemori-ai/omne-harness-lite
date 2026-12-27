import type { ConventionShowing } from '../convention-point.ts'
import type { SurfaceSeen, ShownSurface } from '../ports.ts'
import { placeIn } from './convention-files.ts'
import { mentionedFile } from './file-identity.ts'
import type { WatchedInstance } from './file-watch.ts'
import { Listeners } from './listeners.ts'

/** What a drawing of a directory says is in front of the person. Out of sight nothing is. */
export class SurfaceSight {
  readonly #told = new Listeners()
  readonly #of: Readonly<{ at: WatchedInstance; directory: string; workspace: string }>
  #showing: SurfaceSeen | null = null
  #isSeen = false

  constructor(of: Readonly<{ at: WatchedInstance; directory: string; workspace: string }>) {
    this.#of = of
  }

  readonly seen: ShownSurface['seen'] = {
    read: () => (this.#isSeen ? this.#showing : null),
    watch: this.#told.subscribe,
  }

  readonly show = (what: ConventionShowing | null): void => {
    const { at, directory, workspace } = this.#of
    const path = what === null ? null : placeIn(directory, what.path)
    this.#showing =
      what === null || path === null
        ? null
        : {
            mention: mentionedFile({ at, path }, workspace),
            version: what.version,
            chosen: what.chosen === undefined ? null : { ...what.chosen, isDrafted: false },
          }
    this.#told.tell()
  }

  inSight(isSeen: boolean): void {
    if (this.#isSeen === isSeen) return
    this.#isSeen = isSeen
    this.#told.tell()
  }
}
