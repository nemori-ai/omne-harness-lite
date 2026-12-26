import { mediaAddress, type PartAnswer, type PartAsk } from '../shared/media-path.ts'

type Played = Readonly<{
  mediaType: string
  bytes: number
  read: (range: Readonly<{ from: number; to: number }>) => Promise<Uint8Array | null>
}>
type Address = Readonly<{
  url: string
  ready: Promise<boolean>
  arrived: () => Promise<boolean>
  close: () => void
}>

/** The way to the forwarding layer, as far as an address needs it. */
export type PartsLine = Readonly<{
  page: string
  /** False where that layer has no addresses to play from: it may be older than this page. */
  playsParts: () => boolean
  /** Settles once an ask can reach this page; false when it cannot. */
  open: () => Promise<boolean>
  /** Whether the part of `url` that was asked for last came to the player; false when that cannot be told. */
  arrived: (url: string) => Promise<boolean>
}>

/** The recordings this page plays from an address, each until it is closed. What is asked of one is read then, and not kept. */
export class PlayedParts {
  readonly #held = new Map<string, Played>()
  readonly #newId: () => string
  #line: PartsLine | null = null

  constructor(newId: () => string = () => crypto.randomUUID()) {
    this.#newId = newId
  }

  follow(line: PartsLine): void {
    this.#line = line
  }

  readonly addressOf = (played: Played): Address | null => {
    const line = this.#line
    if (line?.playsParts() !== true) return null
    const id = this.#newId()
    this.#held.set(id, played)
    const url = mediaAddress(line.page, id)
    return {
      url,
      ready: line.open(),
      arrived: () => line.arrived(url),
      close: () => void this.#held.delete(id),
    }
  }

  async answer({ id, from, to }: PartAsk): Promise<PartAnswer> {
    const played = this.#held.get(id)
    if (played === undefined) return { kind: 'none' }
    const { bytes: total, mediaType, read } = played
    if (from >= total) return { kind: 'past', total }
    const bytes = await read({ from, to: Math.min(to, total) }).catch(() => null)
    return bytes === null || !this.#held.has(id)
      ? { kind: 'none' }
      : { kind: 'part', bytes, total, mediaType }
  }
}

export const playedParts = new PlayedParts()
