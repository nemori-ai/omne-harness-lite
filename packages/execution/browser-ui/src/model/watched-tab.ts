import type { BrowserAnswer, BrowserInput, BrowserSight } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import {
  Follow,
  LiveHand,
  LivePictures,
  operates,
  type Draw,
  type LiveRoom,
  type Schedule,
} from '@omne-harness/ui-kit'
import { sent } from './answers.ts'
import type { BrowserClient } from './client.ts'
import { NOTHING_SEEN, seen, type TabSightState } from './tab-sight.ts'

export type Screen = Readonly<{
  draw: Draw
  copied: (text: string) => void
}>

const PART_BYTES = 256 * 1_024
const LOST: TabSightState['notice'] = {
  kind: 'unknown',
  text: '刚才的操作不知道到没到，请看画面再接着做。',
}

/** One tab a person looks at: what is known of it, its pictures as they come, and what they do to it. */
export const goesOn = ({ act }: BrowserInput): boolean => act !== 'move' && act !== 'up'

export class WatchedTab {
  #state: TabSightState = NOTHING_SEEN
  #room: LiveRoom | undefined
  readonly #listeners = new Set<() => void>()
  readonly #client: BrowserClient
  readonly #place: Readonly<{ tenant: TenantId; tab: string }>
  readonly #screen: Screen
  readonly #pictures: LivePictures
  readonly #sights: Follow<LiveRoom, BrowserSight>
  readonly #hand: LiveHand<BrowserInput>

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
    this.#pictures = new LivePictures(screen.draw, () => this.#sights.again())
    this.#sights = new Follow<LiveRoom, BrowserSight>(
      {
        open: (room, signal) =>
          client.observe['observe-tab']({ ...this.#place, ...room }, { signal }),
        hear: sight => this.#see(sight),
        link: link => this.#set({ ...this.#state, link, asked: null }),
        fresh: () => this.#pictures.close(),
      },
      deps.schedule,
    )
    const by = crypto.randomUUID()
    this.#hand = new LiveHand(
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
  look(room: LiveRoom): void {
    const { width, height, pixels } = this.#room ?? {}
    if (width === room.width && height === room.height && pixels === room.pixels) return
    this.#room = room
    this.#sights.look(room)
  }

  /** Nobody looks: no picture is taken for them. */
  leave(): void {
    this.#room = undefined
    this.#sights.leave()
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

  #see(sight: BrowserSight): void {
    if (sight.kind === 'picture') this.#pictures.take(sight)
    else if (sight.kind === 'copied') this.#screen.copied(sight.text)
    else {
      this.#set(seen(this.#state, sight))
      if (sight.kind === 'held' && !operates(this.#state.hold)) this.#hand.drop()
      return
    }
    if (this.#state.link !== 'live') this.#set({ ...this.#state, link: 'live' })
  }
}
