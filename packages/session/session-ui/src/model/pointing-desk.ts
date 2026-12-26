import type { ComposerHandles } from './composer-handles.ts'
import type { DraftDesk } from './draft-desk.ts'
import { isListedFrozen, wasFrozen } from './frozen.ts'
import { pointedOfThing } from './mention-list.ts'
import type { SessionDriver } from './session-driver.ts'
import { pointedAnew, type Pointed } from './words.ts'

type AttachDirectory = (session: string, directory: string) => Promise<boolean>
type Give = () => readonly Pointed[]
type At = Readonly<{ tenant: string; session: string }>

export type LateTo = At & Readonly<{ names: readonly string[] }>

export type SessionPointing = Readonly<{
  /** Puts them where the caret stands and gives the person the caret; or answers why not. Late ones go into the words of
   * the session they were meant for, on show or not, and take nobody's caret. */
  point: (things: readonly Pointed[], late?: LateTo) => true | string
  can: () => true | string
  /** What a file of this device, or what was pointed at, is where the session works; null when it is not known there. */
  locate: (at: string | Pointed, within?: At) => Promise<Pointed | null>
  exchange: (attached: string, thing: Pointed) => true | string
  /** Has the session work in a directory of this device too; asks which way where others work there. */
  attach: (directory: string) => Promise<boolean>
  /** While the focus stands on something that can be pointed at; the answer takes it back. */
  offer: (give: Give) => () => void
  /** What a drag carries them under, as JSON, to be pointed at where it is dropped. */
  drag: string
}>

export const POINTED_DRAG = 'application/x-omne-pointed'

export const NOTHING_TO_POINT_AT = '没有可以指的东西'
const FROZEN = '会话已冻结，不能再发消息'
const NO_FIELD = '没有打开的会话，或这个会话现在不收话'

export class PointingDesk implements SessionPointing {
  readonly #handles: ComposerHandles
  readonly #driver: () => SessionDriver | undefined
  readonly #attach: AttachDirectory
  readonly #scope: () => string | undefined
  readonly #drafts: DraftDesk
  #offered: Give | null = null
  #inFront: Give | null = null

  constructor(
    handles: ComposerHandles,
    driver: () => SessionDriver | undefined,
    attach: AttachDirectory,
    scope: () => string | undefined,
    drafts: DraftDesk,
  ) {
    this.#drafts = drafts
    this.#scope = scope
    this.#attach = attach
    this.#handles = handles
    this.#driver = driver
  }

  readonly drag = POINTED_DRAG

  readonly can = (): true | string => {
    if (this.#handles.current() === undefined) return NO_FIELD
    const state = this.#driver()?.getState()
    const isFrozen =
      state?.session.kind === 'open' &&
      (wasFrozen(state.session.content.entries) || isListedFrozen(state, state.session.session))
    return isFrozen ? FROZEN : true
  }

  readonly point = (things: readonly Pointed[], late?: LateTo): true | string => {
    const shown = this.#handles.current()
    const isElsewhere =
      late !== undefined && (shown?.session !== late.session || this.#scope() !== late.tenant)
    if (things.length === 0) return NOTHING_TO_POINT_AT
    if (late !== undefined) this.#drafts.landed(late.tenant, late.session, late.names)
    if (isElsewhere) return this.#drafts.point(late.tenant, late.session, things)
    const done = this.#put(things, late !== undefined)
    if (done === true) void this.#versions(things)
    return done
  }

  #put(things: readonly Pointed[], isLate = false): true | string {
    const can = this.can()
    return can === true ? (this.#handles.current()?.point(things, isLate) ?? NO_FIELD) : can
  }

  readonly drop = (things: readonly Pointed[]): true | string => {
    const done = this.#put(things)
    if (done === true) this.#handles.current()?.check(things)
    return done
  }

  readonly locate = async (at: string | Pointed, within?: At): Promise<Pointed | null> => {
    const session = within?.session ?? this.#session()
    const named =
      typeof at === 'string' ? { path: at } : { source: at.source, identity: at.identity }
    const answer = session === null ? null : await this.#driver()?.locateMention(session, named)
    if (answer?.outcome !== 'succeeded' || answer.body.thing === null) return null
    const now = pointedOfThing(answer.body.thing)
    return typeof at === 'string' ? now : pointedAnew(at, now)
  }

  readonly exchange = (attached: string, thing: Pointed): true | string => {
    const done = this.#handles.current()?.exchange(attached, thing) ?? NO_FIELD
    if (done === true) void this.#versions([thing])
    return done
  }

  readonly attach = async (directory: string): Promise<boolean> => {
    const session = this.#session()
    return session !== null && this.#attach(session, directory)
  }

  readonly offer = (give: Give): (() => void) => {
    this.#offered = give
    return () => {
      if (this.#offered === give) this.#offered = null
    }
  }

  follow(give: Give): () => void {
    this.#inFront = give
    return () => {
      if (this.#inFront === give) this.#inFront = null
    }
  }

  atHand(): readonly Pointed[] {
    const offered = this.#offered?.() ?? []
    return offered.length > 0 ? offered : (this.#inFront?.() ?? [])
  }

  async #versions(things: readonly Pointed[]): Promise<void> {
    const session = this.#session()
    const driver = this.#driver()
    if (session === null || driver === undefined) return
    for (const { source, identity, version } of things) {
      if (version !== null) continue
      const answer = await driver.locateMention(session, { source, identity })
      const now = answer.outcome === 'succeeded' ? answer.body.thing?.version : null
      if (now != null) this.#handles.current()?.version({ source, identity }, now)
    }
  }

  at(): At | null {
    const session = this.#session()
    const tenant = this.#scope()
    return session === null || tenant === undefined ? null : { tenant, session }
  }

  #session(): string | null {
    const state = this.#driver()?.getState().session
    return state?.kind === 'open' ? state.session : null
  }
}
