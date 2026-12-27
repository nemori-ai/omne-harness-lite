import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { pointedFile } from './pointed-file.ts'
import type { Pointed } from './words.ts'
import {
  isSurface,
  type DraftMarks,
  type FileViewer,
  type Previewed,
  type SurfaceSeen,
} from './preview-files.ts'

export type SentMention = NonNullable<
  Parameters<ClientOf<SessionProtocol>['send-input']>[0]['mentions']
>[number]

/** What the person has in front of them in the preview, as a thing the next message can point at. */
export type LookingAt = Readonly<{
  source: string
  identity: string
  shown: string
  version: string
  isDrafted: boolean
}>

/** The commands of the application itself: they are for the system, and no model reads them. */
const OFFICIAL_COMMANDS = 'omne-official:'
export const isForTheSystem = (command: string | null | undefined): boolean =>
  command?.startsWith(OFFICIAL_COMMANDS) === true

export const mentionOf = ({ isDrafted, ...looking }: LookingAt): SentMention => ({
  ...looking,
  by: 'interface',
  at: null,
  drafted: isDrafted,
})

type Seen = SurfaceSeen & Readonly<{ isDrafted: boolean }>

/** The file on show in the preview, by itself or on a surface, while it is in front and its owner says how to point at it. */
export class LookingDesk {
  readonly #listeners = new Set<() => void>()
  #shown: Previewed | null = null
  #front: FileViewer['front'] | undefined
  #unwatch: () => void = () => undefined
  #now: LookingAt | null = null
  #leftOut: string | null = null
  #drafts: DraftMarks | undefined

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  readonly read = (): LookingAt | null =>
    this.#now === null || this.#now.identity === this.#leftOut ? null : this.#now

  open(): Pick<LookingAt, 'source' | 'identity'> | null {
    if (this.#now === null) return null
    const { source, identity } = this.#now
    return { source, identity }
  }

  pointed(): readonly Pointed[] {
    const seen = this.#seen()
    return seen === null ? [] : [pointedFile(seen.mention, seen)]
  }

  /** `shown` is what the tab on show has, whether or not the preview is. */
  show(shown: Previewed | null, viewer: Pick<FileViewer, 'front' | 'drafts'> | undefined): void {
    const front = viewer?.front
    this.#drafts = viewer?.drafts
    if (front !== this.#front || shown !== this.#shown) {
      this.#unwatch()
      this.#front = front
      this.#shown = shown
      const from = shown !== null && isSurface(shown) ? shown.seen : front
      this.#unwatch = from?.watch(() => this.#look()) ?? (() => undefined)
    }
    this.#look()
  }

  /** Whether the person has changes to it on this device that are not saved. */
  isDrafted(identity: string): boolean {
    return this.#drafts?.read().has(identity) ?? false
  }

  /** Not with the next message; again once that was sent, or another file was on show. */
  leaveOut(): void {
    this.#leftOut = this.#now?.identity ?? null
    this.#tell()
  }

  sent(): void {
    if (this.#leftOut === null) return
    this.#leftOut = null
    this.#tell()
  }

  close(): void {
    this.show(null, undefined)
  }

  #seen(): Seen | null {
    const shown = this.#shown
    if (shown === null) return null
    if (isSurface(shown)) {
      const seen = shown.seen.read()
      return seen === null ? null : { ...seen, isDrafted: this.isDrafted(seen.mention.identity) }
    }
    const front = this.#front?.read() ?? null
    const mention =
      front !== null && shown.source.identity === front.identity
        ? (shown.mention?.() ?? null)
        : null
    if (mention === null || front === null) return null
    const { version, chosen, isDrafted } = front
    return { mention, version, chosen, isDrafted }
  }

  #look(): void {
    const seen = this.#seen()
    const next =
      seen === null
        ? null
        : {
            source: seen.mention.source,
            identity: seen.mention.identity,
            shown: seen.mention.shown,
            version: seen.version,
            isDrafted: seen.isDrafted,
          }
    if (JSON.stringify(next) === JSON.stringify(this.#now)) return
    if (next !== null && next.identity !== this.#leftOut) this.#leftOut = null
    this.#now = next
    this.#tell()
  }

  #tell(): void {
    for (const listener of Array.from(this.#listeners)) listener()
  }
}
