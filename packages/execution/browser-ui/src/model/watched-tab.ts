import type { BrowserAnswer, BrowserInput, BrowserSight } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import { sent } from './answers.ts'
import { Hand } from './hand.ts'
import { Pictures, type Draw } from './pictures.ts'
import { NOTHING_SEEN, operates, seen, type Link, type TabSightState } from './tab-sight.ts'
import { timeout, type BrowserClient, type Schedule } from './watch.ts'

/** The room the page is shown in, in pixels of the page, and how many of the screen it is wide. */
export type Room = Readonly<{ width: number; height: number; pixels: number }>
export type Screen = Readonly<{
  draw: Draw
  copied: (text: string) => void
}>

const RETRY_MS = 1_000
const PART_BYTES = 256 * 1_024
const LOST: TabSightState['notice'] = {
  kind: 'unknown',
  text: '刚才的操作不知道到没到，请看画面再接着做。',
}

const linkAfter = (end: Readonly<{ kind: string; outcome?: string }>): Link => {
  if (end.kind === 'ended') return 'closed'
  if (end.kind !== 'refused') return 'away'
  return end.outcome === 'basis-unavailable' ? 'away' : 'refused'
}

/** One tab a person looks at: what is known of it, its pictures as they come, and what they do to it. */
/** Whether the person is past what they were last told: more than the pointer drifting over the page. */
export const goesOn = ({ act }: BrowserInput): boolean => act !== 'move' && act !== 'up'

export class WatchedTab {
  #state: TabSightState = NOTHING_SEEN
  #watching: AbortController | undefined
  #retry: (() => void) | undefined
  #room: Room | undefined
  readonly #listeners = new Set<() => void>()
  readonly #client: BrowserClient
  readonly #place: Readonly<{ tenant: TenantId; tab: string }>
  readonly #screen: Screen
  readonly #schedule: Schedule
  readonly #pictures: Pictures
  readonly #hand: Hand

  constructor(
    deps: Readonly<{
      client: BrowserClient
      tenant: TenantId
      tab: string
      screen: Screen
      schedule?: Schedule
    }>,
  ) {
    const { client, tenant, tab, screen } = deps
    this.#client = client
    this.#place = { tenant, tab }
    this.#screen = screen
    this.#schedule = deps.schedule ?? timeout
    this.#pictures = new Pictures(screen.draw, () => this.#watch())
    const by = crypto.randomUUID()
    this.#hand = new Hand(
      async (number, inputs) => {
        const answer = await sent(() =>
          client['use-tab']({ ...this.#place, by, number, inputs: [...inputs] }),
        )
        if (answer.outcome === 'succeeded') return 'done'
        const known = ['conflict', 'not-found', 'invalid', 'denied', 'protocol-rejected']
        return known.includes(answer.outcome) ? 'refused' : 'unknown'
      },
      () => this.#set({ ...this.#state, notice: LOST }),
    )
  }

  getState = (): TabSightState => this.#state
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** Watches from now on in this room; a new room is another watch, and what was drawn stays until its first picture. */
  look(room: Room): void {
    const { width, height, pixels } = this.#room ?? {}
    if (width === room.width && height === room.height && pixels === room.pixels) return
    this.#room = room
    this.#watch()
  }

  /** Nobody looks: no picture is taken for them. */
  leave(): void {
    this.#room = undefined
    this.#stop()
  }

  do(input: BrowserInput): void {
    if (!operates(this.#state.hold)) return
    if (this.#state.notice !== null && goesOn(input)) this.#set({ ...this.#state, notice: null })
    this.#hand.do(input)
  }

  /** The person's word on what the page asked; without an answer, no. */
  async answer(answer?: BrowserAnswer): Promise<void> {
    const { asked } = this.#state
    if (asked === null) return
    this.#set({ ...this.#state, asked: null })
    const { ask } = asked
    const said = await sent(() =>
      this.#client['answer-tab']({
        ...this.#place,
        ask,
        ...(answer === undefined ? {} : { answer }),
      }),
    )
    if (said.outcome === 'unsent' || said.outcome === 'uncertain' || said.outcome === 'unavailable')
      this.#set({ ...this.#state, notice: LOST })
  }

  /** Hands the files the person picked over, part after part, and then says so. One that is refused ends it with a no. */
  async hand(files: readonly File[]): Promise<void> {
    const { asked } = this.#state
    if (asked === null) return
    for (const [file, { name, size }] of files.entries())
      for (let part = 0; part === 0 || part * PART_BYTES < size; part += 1) {
        const piece = files[file]!.slice(part * PART_BYTES, (part + 1) * PART_BYTES)
        const bytes = new Uint8Array(await piece.arrayBuffer())
        const { ask } = asked
        const taken = await sent(() =>
          this.#client['hand-file']({ ...this.#place, ask, file, name, part, bytes }),
        )
        if (taken.outcome === 'succeeded') continue
        const reason = 'body' in taken ? (taken.body as { reason?: string }).reason : undefined
        const text =
          reason === 'too-large' ? `「${name}」太大了，交不进去。` : `「${name}」没有交进去。`
        await this.answer()
        this.#set({ ...this.#state, notice: { kind: 'refused', text } })
        return
      }
    await this.answer(files.length === 0 ? undefined : { files: files.length })
  }

  #set(state: TabSightState): void {
    this.#state = state
    for (const listener of this.#listeners) listener()
  }

  #stop(): void {
    this.#retry?.()
    this.#retry = undefined
    this.#watching?.abort()
    this.#watching = undefined
    this.#pictures.close()
  }

  #see(sight: BrowserSight): void {
    if (sight.kind === 'picture') this.#pictures.take(sight)
    else if (sight.kind === 'copied') this.#screen.copied(sight.text)
    else {
      if (sight.kind === 'held' && !operates(sight.hold)) this.#hand.drop()
      this.#set(seen(this.#state, sight))
      return
    }
    if (this.#state.link !== 'live') this.#set({ ...this.#state, link: 'live' })
  }

  #watch(): void {
    this.#stop()
    const room = this.#room
    if (room === undefined) return
    const watching = new AbortController()
    this.#watching = watching
    void this.#follow(room, watching.signal).then(link => {
      if (watching !== this.#watching) return
      this.#set({ ...this.#state, link, asked: null })
      if (link === 'away') this.#retry = this.#schedule(RETRY_MS, () => this.#watch())
    })
  }

  async #follow(room: Room, signal: AbortSignal): Promise<Link> {
    try {
      const sights = this.#client.observe['observe-tab']({ ...this.#place, ...room }, { signal })
      for (;;) {
        const next = await sights.next()
        if (signal.aborted) return 'away'
        if (next.done === true) return linkAfter(next.value)
        this.#see(next.value)
      }
    } catch {
      return 'away'
    }
  }
}
