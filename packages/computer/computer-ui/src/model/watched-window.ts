import type { ComputerSight } from '@omne-harness/computer-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import {
  Follow,
  LivePictures,
  type Draw,
  type HoldFact,
  type LiveLink,
  type LiveRoom,
  type Schedule,
} from '@omne-harness/ui-kit'
import type { ComputerClient } from './client.ts'

/** One window as whoever looks at it knows it. `dark`: the system has not let omne see the screen. */
export type WindowState = Readonly<{
  link: LiveLink
  hold: HoldFact | null
  title: string | null
  onScreen: boolean
  dark: boolean
  size: Readonly<{ width: number; height: number }> | null
}>
const NOTHING_SEEN: WindowState = {
  link: 'reading',
  hold: null,
  title: null,
  onScreen: true,
  dark: false,
  size: null,
}

/** One window a person looks at: what is known of it, and its pictures as they come. It takes no input at all. */
export class WatchedWindow {
  #state = NOTHING_SEEN
  #pixels: number | undefined
  readonly #listeners = new Set<() => void>()
  readonly #pictures: LivePictures
  readonly #sights: Follow<number, ComputerSight>

  constructor(
    deps: Readonly<{
      client: ComputerClient
      tenant: TenantId
      window: string
      draw: Draw
      schedule?: Schedule
    }>,
  ) {
    const { client, tenant, window, draw } = deps
    this.#pictures = new LivePictures(
      (image, size) => {
        const { width, height } = this.#state.size ?? {}
        if (width !== size.width || height !== size.height) this.#set({ size })
        draw(image, size)
      },
      () => this.#sights.again(),
    )
    this.#sights = new Follow<number, ComputerSight>(
      {
        open: (pixels, signal) =>
          client.observe['observe-window']({ tenant, window, pixels }, { signal }),
        hear: sight => this.#see(sight),
        link: link => this.#set({ link }),
        fresh: () => this.#pictures.close(),
      },
      deps.schedule,
    )
  }

  getState = (): WindowState => this.#state
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  look({ pixels }: Pick<LiveRoom, 'pixels'>): void {
    if (this.#pixels === pixels) return
    this.#pixels = pixels
    this.#sights.look(pixels)
  }
  /** Nobody looks: no picture is taken for them. */
  leave(): void {
    this.#pixels = undefined
    this.#sights.leave()
  }

  #set(more: Partial<WindowState>): void {
    this.#state = { ...this.#state, ...more }
    for (const listener of this.#listeners) listener()
  }
  #see(sight: ComputerSight): void {
    switch (sight.kind) {
      case 'held':
        return this.#set({ hold: sight.hold })
      case 'face':
        return this.#set({ title: sight.title, onScreen: sight.onScreen })
      case 'dark':
        return this.#set({ dark: true, link: 'live' })
      case 'picture':
        if (this.#state.link !== 'live' || this.#state.dark)
          this.#set({ link: 'live', dark: false })
        this.#pictures.take(sight)
    }
  }
}
