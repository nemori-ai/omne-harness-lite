import type { ComposerHandles } from './composer-handles.ts'
import { pointedOfThing } from './mention-list.ts'
import type { SessionDriver } from './session-driver.ts'
import { MOST_POINTED, pointedAnew, type Pointed } from './words.ts'

type AttachDirectory = (session: string, directory: string) => Promise<boolean>
type Give = () => readonly Pointed[]

/** Points the agent of the session that is open at things, from wherever a person finds them. */
export type SessionPointing = Readonly<{
  /** Puts them where the caret stands and gives the person the caret; or answers why not. */
  point: (things: readonly Pointed[]) => true | string
  can: () => true | string
  /** What a file of this device, or what was pointed at, is where the session works; null when it is not known there. */
  locate: (at: string | Pointed) => Promise<Pointed | null>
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
const NO_FIELD = '没有打开的会话，或这个会话现在不收话'
export const TOO_MANY = `一句话最多指 ${String(MOST_POINTED)} 样`

export class PointingDesk implements SessionPointing {
  readonly #handles: ComposerHandles
  readonly #driver: () => SessionDriver | undefined
  readonly #attach: AttachDirectory
  readonly #scope: () => string | undefined
  #offered: Give | null = null
  #inFront: Give | null = null

  constructor(
    handles: ComposerHandles,
    driver: () => SessionDriver | undefined,
    attach: AttachDirectory,
    scope: () => string | undefined,
  ) {
    this.#scope = scope
    this.#attach = attach
    this.#handles = handles
    this.#driver = driver
  }

  readonly drag = POINTED_DRAG

  readonly can = (): true | string => (this.#handles.current() === undefined ? NO_FIELD : true)

  readonly point = (things: readonly Pointed[]): true | string => {
    const handle = this.#handles.current()
    if (handle === undefined) return NO_FIELD
    if (things.length === 0) return NOTHING_TO_POINT_AT
    const done = handle.point(things)
    if (done === true) void this.#versions(things)
    return done
  }

  readonly locate = async (at: string | Pointed): Promise<Pointed | null> => {
    const session = this.#session()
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

  at(): Readonly<{ tenant: string; session: string }> | null {
    const session = this.#session()
    const tenant = this.#scope()
    return session === null || tenant === undefined ? null : { tenant, session }
  }

  #session(): string | null {
    const state = this.#driver()?.getState().session
    return state?.kind === 'open' ? state.session : null
  }
}
