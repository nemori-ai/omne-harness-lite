import { createPageAskStore, type PageAskStore } from './page-version.ts'
import {
  createFigureStore,
  type Fallen,
  type FigureStore,
  type ItemOf,
  type LogoutResult,
  type Projection,
  type ScopeSource,
  type ShellLogin,
  type ShellSlots,
  type SidebarSide,
  type SlotConflict,
  type SlotName,
  type Toast,
  type ToastBoard,
  type TroubleMoment,
} from '@omne-harness/shell-contract'
import type { SizeController, SizeTier } from '@omne-harness/ui-kit'
import type { TokenNow } from './changes-sheet.ts'
import type { Face, FacePreference } from './face.ts'
import type { Lack, LackSlot, PageLacks } from './lacks.ts'
import { paletteSwitch, type PaletteSwitch } from './palette.tsx'
import { phraseRelay, type PhraseRelay } from './phrase-relay.ts'
import { redrawRelay, type RedrawRelay } from './redraw.ts'

export const LOGIN_EXPIRED_TEXT = '登录已经失效，请重新登录。'
export const LOGOUT_UNKNOWN_TEXT = '本机已经退出。服务端是否已注销这次登录，没有得到确认。'

type Listeners<T> = {
  add(listener: (value: T) => void): () => void
  emit(value: T): void
}

function listeners<T>(): Listeners<T> {
  const set = new Set<(value: T) => void>()
  return {
    add(listener) {
      set.add(listener)
      return () => {
        set.delete(listener)
      }
    },
    emit(value) {
      for (const listener of Array.from(set)) listener(value)
    },
  }
}

type Tokens = Readonly<Record<string, string>>

export type AppTokens = Readonly<{ tokens: Tokens; look: string | undefined }>

export type Watched<T> = {
  get(): T
  subscribe(listener: (value: T) => void): () => void
}

/** The object a page was brought up on, kept until another choice. */
export type PageFocus = Readonly<{ page: string; subject: string }>

export type PageLeft = Readonly<{
  id: string
  title: string
  by: string | undefined
  named: string | undefined
}>

export type PageChoice = Watched<string | undefined> & {
  readonly focus: Watched<PageFocus | undefined>
  readonly left: Watched<PageLeft | undefined>
  readonly choices: Watched<number>
  choose(pageId: string, subject?: string): void
  forget(): void
}

export type { Face } from './face.ts'

export type FacePerformer = (to: Face, swap: () => void) => void

export type FaceChoice = Watched<Face> & {
  readonly two: Watched<boolean>
  turn(): void
  perform(performer: FacePerformer): () => void
  told(said: boolean): void
}

export type ToldPlace = 'home' | 'back' | 'desk'

/** The told note on show: the newest toast a module handed over while there was room to write it, and where. */
export type Said = Readonly<{ key: string; owner: object; toast: Toast; at: ToldPlace }>

/** Toasts as told notes, with no timer and no queue: without room a toast is dropped; a move of the room puts the note away. */
export type ToldBoard = ToastBoard & {
  said(): Said | undefined
  subscribe(listener: () => void): () => void
  dismiss(): void
  place(): ToldPlace | undefined
  room(place: ToldPlace | undefined): void
  roomed(listener: () => void): () => void
}

type SlotSource = ShellSlots &
  Readonly<{
    owner(slot: 'pages', id: string): string | undefined
    told(point: string, id: string, moment: TroubleMoment): (thrown: unknown) => void
    tenantPluginAt?(point: string, key: string, id: string): string | undefined
  }>

/** What the page reads the slots through: the shell on the tree stands behind it once it loaded. */
export type SlotRelay = Required<SlotSource> & { bind(source: SlotSource): () => void }

type SlotWatcher = { slot: SlotName; listener: () => void; stop: () => void }

const NOTHING: readonly never[] = Object.freeze([])
const idle = (): void => undefined

function slotRelay(): SlotRelay {
  let source: SlotSource | undefined
  const watchers = new Set<SlotWatcher>()
  const follow = (next: SlotSource | undefined): void => {
    source = next
    for (const watcher of Array.from(watchers)) {
      watcher.stop()
      watcher.stop = next?.subscribe(watcher.slot, watcher.listener) ?? idle
      watcher.listener()
    }
  }
  return {
    items: <K extends SlotName>(slot: K): readonly ItemOf<K>[] => source?.items(slot) ?? NOTHING,
    conflicts: (slot): readonly SlotConflict[] => source?.conflicts(slot) ?? NOTHING,
    owner: (slot, id) => source?.owner(slot, id),
    told: (point, id, moment) => source?.told(point, id, moment) ?? idle,
    tenantPluginAt: (point, key, id) => source?.tenantPluginAt?.(point, key, id),
    subscribe(slot, listener) {
      const watcher = { slot, listener, stop: source?.subscribe(slot, listener) ?? idle }
      watchers.add(watcher)
      return () => {
        watcher.stop()
        watchers.delete(watcher)
      }
    },
    bind(next) {
      follow(next)
      return () => {
        if (source === next) follow(undefined)
      }
    },
  }
}

export type LackRelay = PageLacks & { bind(source: PageLacks): () => void }

function lackRelay(): LackRelay {
  let source: PageLacks | undefined
  const changed = listeners<undefined>()
  let stop = idle
  const follow = (next: PageLacks | undefined): void => {
    stop()
    source = next
    stop = next?.subscribe(() => changed.emit(undefined)) ?? idle
    changed.emit(undefined)
  }
  return {
    of: (slot: LackSlot, id: string): readonly Lack[] => source?.of(slot, id) ?? NOTHING,
    subscribe: listener => changed.add(() => listener()),
    bind(next) {
      follow(next)
      return () => {
        if (source === next) follow(undefined)
      }
    },
  }
}

export type Outside = Readonly<{
  warn(text: string): void
  navigate(pageId: string, subject?: string): void
}>

export type OutsideRelay = Outside & { bind(source: Outside): () => void }

function outsideRelay(): OutsideRelay {
  let source: Outside | undefined
  return {
    warn: text => source?.warn(text),
    navigate: (pageId, subject) => source?.navigate(pageId, subject),
    bind(next) {
      source = next
      return () => {
        if (source === next) source = undefined
      }
    },
  }
}

export type SizeRelay = Pick<SizeController, 'current' | 'set'> & {
  bind(source: Pick<SizeController, 'current' | 'set'>): () => void
}

const DEFAULT_SIZE: SizeTier = 'medium'

function sizeRelay(): SizeRelay {
  let source: Pick<SizeController, 'current' | 'set'> | undefined
  return {
    current: () => source?.current() ?? DEFAULT_SIZE,
    set: tier => source?.set(tier),
    bind(next) {
      source = next
      return () => {
        if (source === next) source = undefined
      }
    },
  }
}

export type KeyRelay = Readonly<{
  changes(): Readonly<Record<string, string | null>>
  bind(source: () => Readonly<Record<string, string | null>>): () => void
}>

function keyRelay(): KeyRelay {
  let source: (() => Readonly<Record<string, string | null>>) | undefined
  return {
    changes: () => source?.() ?? {},
    bind(next) {
      source = next
      return () => void (source === next && (source = undefined))
    },
  }
}

export type ShellState = {
  readonly slots: SlotRelay
  readonly keys: KeyRelay
  readonly size: SizeRelay
  readonly palette: PaletteSwitch
  readonly lacks: LackRelay
  readonly redraw: RedrawRelay
  readonly phrases: PhraseRelay
  readonly told: ToldBoard
  readonly pageAsk: PageAskStore
  readonly figure: FigureStore
  /** The modules that put each page, by page id. A page on show has one: that module is in front. */
  readonly pageOwners: Map<string, readonly object[]>
  readonly login: ShellLogin
  readonly scope: ScopeSource
  readonly page: PageChoice
  readonly face: FaceChoice
  readonly notice: Watched<string | undefined>
  readonly sheet: Watched<string> & { set(css: string): void }
  readonly projection: Watched<Projection | undefined> & { set(projection: Projection): void }
  readonly outside: OutsideRelay
  readonly fallen: Watched<readonly Fallen[]> & { set(fallen: readonly Fallen[]): void }
  readonly appTokens: Watched<AppTokens> & { set(tokens: AppTokens): void }
  readonly side: Watched<SidebarSide> & { set(side: SidebarSide): void }
  readonly knowsToken: (name: string) => boolean
  readonly tokens: () => readonly TokenNow[]
  dispose(): void
}

function cell<T>(initial: T): Watched<T> & { set(value: T): void } {
  let value = initial
  const changed = listeners<T>()
  return {
    get: () => value,
    set(next) {
      if (Object.is(value, next)) return
      value = next
      changed.emit(next)
    },
    subscribe: changed.add,
  }
}

function pageChoice(
  slots: SlotRelay,
  nameOf: (by: string) => string,
): PageChoice & { dispose(): void } {
  const chosen = cell<string | undefined>(undefined)
  const shown = cell<string | undefined>(undefined)
  const focus = cell<PageFocus | undefined>(undefined)
  const left = cell<PageLeft | undefined>(undefined)
  const choices = cell(0)
  const pages = () => slots.items('pages')
  let seen: PageLeft | undefined
  let grace: ReturnType<typeof setTimeout> | undefined
  const there = (id: string | undefined): boolean => pages().some(page => page.id === id)
  const giveUp = (): void => {
    grace = undefined
    const gone = chosen.get()
    if (gone === undefined || there(gone)) return
    left.set(seen?.id === gone ? seen : { id: gone, title: gone, by: undefined, named: undefined })
    chosen.set(undefined)
    settle()
  }
  const settle = (): void => {
    const current = chosen.get()
    const page = pages().find(each => each.id === current)
    if (page !== undefined) {
      const by = slots.owner('pages', page.id)
      seen = {
        id: page.id,
        title: page.title,
        by,
        named: by === undefined ? undefined : nameOf(by),
      }
    }
    if (current !== undefined && page === undefined) grace ??= setTimeout(giveUp, 0)
    shown.set(current ?? (left.get() === undefined ? pages()[0]?.id : undefined))
    if (focus.get()?.page !== shown.get()) focus.set(undefined)
  }
  const unsubscribe = slots.subscribe('pages', settle)
  const stop = (): void => {
    unsubscribe()
    clearTimeout(grace)
  }
  settle()
  return {
    get: shown.get,
    subscribe: shown.subscribe,
    focus: { get: focus.get, subscribe: focus.subscribe },
    left: { get: left.get, subscribe: left.subscribe },
    choices: { get: choices.get, subscribe: choices.subscribe },
    choose(pageId, subject) {
      if (!pages().some(page => page.id === pageId)) return
      chosen.set(pageId)
      left.set(undefined)
      focus.set(subject === undefined ? undefined : { page: pageId, subject })
      settle()
      choices.set(choices.get() + 1)
    },
    forget() {
      left.set(undefined)
      settle()
    },
    dispose: stop,
  }
}

function faceChoice(
  slots: ShellSlots,
  login: ShellLogin,
  preference: FacePreference,
): FaceChoice & { dispose(): void } {
  let kept = preference.read()
  const shown = cell<Face>(kept)
  const there = (): boolean => slots.items('back').length > 0 || slots.conflicts('back').length > 0
  const two = cell(there())
  let waiting = kept === 'back'
  let said = false
  let saying: ReturnType<typeof setTimeout> | undefined
  let performer: FacePerformer | undefined
  const settle = (): void => {
    two.set(there())
    if (two.get() || said) waiting = false
    if (!two.get() && !waiting) shown.set('front')
  }
  const stopSlots = slots.subscribe('back', settle)
  const stopLogin = login.subscribe(state => {
    if (state !== 'signed-in') return
    shown.set(kept)
    waiting = kept === 'back'
    settle()
  })
  return {
    get: shown.get,
    subscribe: shown.subscribe,
    two: { get: two.get, subscribe: two.subscribe },
    turn() {
      if (!two.get()) return
      const to: Face = shown.get() === 'front' ? 'back' : 'front'
      const swap = (): void => {
        shown.set(to)
        kept = to
        preference.write(to)
      }
      if (performer === undefined) swap()
      else performer(to, swap)
    },
    perform(next) {
      performer = next
      return () => {
        if (performer === next) performer = undefined
      }
    },
    told(next) {
      clearTimeout(saying)
      if (!next) {
        said = false
        return
      }
      saying = setTimeout(() => {
        said = true
        settle()
      }, 0)
    },
    dispose() {
      clearTimeout(saying)
      stopSlots()
      stopLogin()
    },
  }
}

const UNKEPT: FacePreference = { read: () => 'front', write: () => undefined }

function watchedLogin(inner: ShellLogin, notice: { set(text: string | undefined): void }) {
  const login: ShellLogin = {
    state: () => inner.state(),
    subscribe: listener => inner.subscribe(listener),
    login: credentials => inner.login(credentials),
    async logout(): Promise<LogoutResult> {
      notice.set(undefined)
      const result = await inner.logout()
      if (result === 'unknown') notice.set(LOGOUT_UNKNOWN_TEXT)
      return result
    },
  }
  return login
}

export function createToldBoard(): ToldBoard {
  const said = cell<Said | undefined>(undefined)
  const serials = new WeakMap<object, number>()
  let owners = 0
  let place: ToldPlace | undefined
  const waiting = new Set<() => void>()
  const keyOf = (owner: object, id: string): string => {
    let serial = serials.get(owner)
    if (serial === undefined) {
      owners += 1
      serial = owners
      serials.set(owner, serial)
    }
    return `${serial}:${id}`
  }
  return {
    show(owner, toast) {
      if (place !== undefined) said.set({ key: keyOf(owner, toast.id), owner, toast, at: place })
    },
    withdraw(owner) {
      if (said.get()?.owner === owner) said.set(undefined)
    },
    said: said.get,
    subscribe: listener => said.subscribe(() => listener()),
    dismiss: () => said.set(undefined),
    place: () => place,
    room(next) {
      if (next === place) return
      place = next
      said.set(undefined)
      if (next === 'home') for (const listener of Array.from(waiting)) listener()
    },
    roomed(listener) {
      waiting.add(listener)
      return () => void waiting.delete(listener)
    },
  }
}

export function createShellState(
  inner: ShellLogin,
  options: Readonly<{
    /** A line for the login gate from outside the shell, such as "the login expired". */
    notices?: (show: (text: string) => void) => () => void
    knowsToken?: (name: string) => boolean
    tokens?: () => readonly TokenNow[]
    ownerName?: (by: string) => string
    faces?: FacePreference
  }> = {},
): ShellState {
  const slots = slotRelay()
  const told = createToldBoard()
  const scopeCell = cell<string | undefined>(undefined)
  const notice = cell<string | undefined>(undefined)
  const page = pageChoice(slots, options.ownerName ?? (by => `「${by}」`))
  const face = faceChoice(slots, inner, options.faces ?? UNKEPT)
  const stopNotices = options.notices?.(text => notice.set(text))
  const stopLogin = inner.subscribe(state => {
    if (state === 'signed-in') return
    scopeCell.set(undefined)
    page.forget()
  })
  const stopTold = page.subscribe(shown => {
    if (shown !== undefined && told.said()?.toast.action?.page === shown) told.dismiss()
  })
  return {
    slots,
    keys: keyRelay(),
    lacks: lackRelay(),
    redraw: redrawRelay(),
    size: sizeRelay(),
    palette: paletteSwitch(),
    phrases: phraseRelay(),
    told,
    pageAsk: createPageAskStore(),
    figure: createFigureStore(),
    pageOwners: new Map(),
    login: watchedLogin(inner, notice),
    scope: { get: scopeCell.get, set: scopeCell.set, subscribe: scopeCell.subscribe },
    page,
    face,
    notice: { get: notice.get, subscribe: notice.subscribe },
    sheet: cell(''),
    projection: cell<Projection | undefined>(undefined),
    outside: outsideRelay(),
    fallen: cell<readonly Fallen[]>([]),
    appTokens: cell<AppTokens>({ tokens: {}, look: undefined }),
    side: cell<SidebarSide>('start'),
    knowsToken: options.knowsToken ?? (() => false),
    tokens: options.tokens ?? (() => []),
    dispose() {
      stopLogin()
      stopNotices?.()
      stopTold()
      page.dispose()
      face.dispose()
    },
  }
}
