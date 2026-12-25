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
  /** Where the last step of the agent landed, while it is worth showing. */
  agent: AgentStep | null
}>
export type AgentStep = Omit<Extract<ComputerSight, { kind: 'agent' }>, 'kind'>
const SHOWN_MS = 4_000

const NOTHING_SEEN: WindowState = {
  link: 'reading',
  hold: null,
  title: null,
  onScreen: true,
  dark: false,
  size: null,
  agent: null,
}

/** One window a person looks at: what is known of it, and its pictures as they come. It takes no input at all. */
export class WatchedWindow {
  #state = NOTHING_SEEN
  #pixels: number | undefined
  readonly #listeners = new Set<() => void>()
  readonly #pictures: LivePictures
  readonly #sights: Follow<number, ComputerSight>
  #fading: ReturnType<typeof setTimeout> | undefined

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
        // Whoever is not told any more knows it from the list, which is read anew.
        link: link => this.#set({ link, ...(link === 'away' && { hold: null, title: null }) }),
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
  /** Nobody looks: no picture is taken for them, and what was known of it is not known to be so when they come back. */
  leave(): void {
    this.#pixels = undefined
    this.#sights.leave()
    this.#shows(null)
    this.#set({ link: 'reading', hold: null, title: null })
  }

  #shows(agent: AgentStep | null): void {
    clearTimeout(this.#fading)
    if (agent !== null) this.#fading = setTimeout(() => this.#shows(null), SHOWN_MS)
    if (agent !== this.#state.agent) this.#set({ agent })
  }
  #set(more: Partial<WindowState>): void {
    this.#state = { ...this.#state, ...more }
    for (const listener of this.#listeners) listener()
  }
  #see(sight: ComputerSight): void {
    switch (sight.kind) {
      case 'held':
        if (sight.hold.holder === 'person' || sight.hold.locked) this.#shows(null)
        return this.#set({ hold: sight.hold })
      case 'agent': {
        const { step, at, end } = sight
        return this.#shows({ step, at, end })
      }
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
