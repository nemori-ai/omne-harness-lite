import type { UserAttachment } from '@omne-harness/session-protocol'
import type { FileCopy } from '../points.ts'
import { DraftDesk } from './draft-desk.ts'

export type DraftOffer = Readonly<{
  session: string
  draft: string
  /** Who offers: each source gives all of its attachments at once, and whether they are ready. */
  source: string
  attachments: readonly UserAttachment[]
  ready: boolean
  unfinished?: readonly string[]
}>

export type FileHolder = Readonly<{
  session: string
  draft: string
  attach: (
    file: FileCopy,
    from: unknown,
  ) => Promise<Readonly<{ id: string }> | Readonly<{ reason: string | null }>>
  keep: (id: string, isAttached: boolean) => void
}>

/** Where a contribution to the composer gives back what the message being written will carry. */
export type ComposerDrafts = Readonly<{
  offer(offer: DraftOffer): void
  holds(holder: FileHolder): () => void
}>

export type Draft = Readonly<{
  draft: string
  attachments: readonly UserAttachment[]
  ready: boolean
  unfinished: readonly string[]
}>

type Offered = Pick<DraftOffer, 'attachments' | 'ready' | 'unfinished'>
/** The attachments of words taken back: the store offers them itself, as nobody holds their files any more. */
const NONE: readonly UserAttachment[] = Object.freeze([])
const GIVEN_BACK = 'session.given-back'
type Held = { view: Draft; sources: Map<string, Offered> }

export class ComposerDraftStore implements ComposerDrafts {
  readonly #held = new Map<string, Held>()
  readonly #listeners = new Set<() => void>()
  readonly desk: DraftDesk
  #holder: FileHolder | null = null
  #issued = 0

  constructor(desk = new DraftDesk()) {
    this.desk = desk
  }

  #fresh(): Held {
    this.#issued += 1
    return {
      view: {
        draft: `draft-${String(this.#issued)}`,
        attachments: [],
        ready: true,
        unfinished: [],
      },
      sources: new Map(),
    }
  }

  #of(session: string): Held {
    const held = this.#held.get(session) ?? this.#fresh()
    this.#held.set(session, held)
    return held
  }

  #renew(session: string): void {
    this.#held.set(session, this.#fresh())
    for (const listener of this.#listeners) listener()
  }

  readonly read = (session: string): Draft => this.#of(session).view

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  readonly offer = (offer: DraftOffer): void => {
    const held = this.#held.get(offer.session)
    if (held === undefined || held.view.draft !== offer.draft) return
    const { source, attachments, ready, unfinished = [] } = offer
    held.sources.set(source, { attachments, ready, unfinished })
    const offered = [...held.sources.values()]
    held.view = {
      draft: offer.draft,
      attachments: offered.flatMap(each => each.attachments),
      ready: offered.every(each => each.ready),
      unfinished: offered.flatMap(each => each.unfinished ?? []),
    }
    for (const listener of this.#listeners) listener()
  }

  readonly holds = (holder: FileHolder): (() => void) => {
    this.#holder = holder
    return () => {
      if (this.#holder === holder) this.#holder = null
    }
  }

  readonly holderOf = (session: string): FileHolder | null =>
    this.#holder?.session === session && this.#holder.draft === this.read(session).draft
      ? this.#holder
      : null

  readonly givenBack = (session: string): readonly UserAttachment[] =>
    this.#of(session).sources.get(GIVEN_BACK)?.attachments ?? NONE

  /** Attaches again what words taken back carried, before what was given back already. */
  readonly giveBack = (session: string, attachments: readonly UserAttachment[]): void => {
    if (attachments.length > 0)
      this.#holdBack(session, [...attachments, ...this.givenBack(session)])
  }

  readonly takeOff = (session: string): void => this.#holdBack(session, NONE)

  readonly #holdBack = (session: string, attachments: readonly UserAttachment[]): void =>
    this.offer({
      session,
      draft: this.read(session).draft,
      source: GIVEN_BACK,
      attachments,
      ready: true,
    })

  /** The attachments of the message being sent; what is written next is another draft. */
  readonly take = (session: string): readonly UserAttachment[] => {
    const { attachments } = this.#of(session).view
    this.#renew(session)
    return attachments
  }

  /** The composer of this session is gone: what was attached to its draft goes with it. */
  readonly drop = (session: string): void => {
    if (this.#held.has(session)) this.#renew(session)
  }
}
