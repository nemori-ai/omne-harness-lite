import type { PageEvent } from '@omne-harness/browser-contract'
import type { ScriptedSecrets } from '@omne-harness/browser-contract/testing'
import { scriptedScreenPng } from '@omne-harness/execution-environment-contract/testing'
import {
  BROWSER_TEST_SITE,
  type SiteElement,
  type SitePage,
} from '@omne-harness/browser-contract/testing'
import type { SecretResolver } from './instance-types.ts'
import type { TenantIdentityKeep } from './tenant-identity.ts'
import type { BrowserStorage, BrowserStorageOrigin } from './backend.ts'
import { FakePersonPage, type FakeLive, type OpenedListener } from './testing-live.ts'

export type { FakeLive }
import {
  Stopped,
  type BrowserBackend,
  type BrowserCookie,
  type BrowserDriver,
  type DriverAction,
  type DriverOutcome,
  type DriverPage,
  type NodeId,
  type Point,
  type ProcessLease,
  type ScopeKey,
  type SeatTrip,
  type TreeNode,
} from './backend.ts'

export const FAKE_SITE_ORIGIN = 'http://fake.test'
export const FAKE_SILENT_ORIGIN = 'http://silent.test'

export const NO_SECRETS: SecretResolver = async () => ({ kind: 'refused', reason: 'no-secret' })

export const NO_TENANT_IDENTITY: TenantIdentityKeep = {
  load: async () => 'unavailable',
  put: async () => Promise.reject(new Error('nothing is kept')),
  remove: async () => Promise.reject(new Error('nothing is kept')),
  loadStorage: async () => 'unavailable',
  putStorage: async () => Promise.reject(new Error('nothing is kept')),
  removeStorage: async () => Promise.reject(new Error('nothing is kept')),
  markUsed: async () => Promise.reject(new Error('nothing is kept')),
  unmarkUsed: async () => Promise.reject(new Error('nothing is kept')),
  clear: async () => 'unavailable',
  lost: () => undefined,
}

export function memoryTenantIdentity() {
  const entries = new Map<string, readonly BrowserCookie[]>()
  const storage = new Map<string, BrowserStorage>()
  const used = new Set<string>()
  const state = { reachable: true, writesLeft: Infinity, writes: 0, lost: [] as string[] }
  const write = () => {
    if (!state.reachable || state.writesLeft <= 0) throw new Error('the keep cannot be written')
    state.writesLeft -= 1
    state.writes += 1
  }
  const keep: TenantIdentityKeep = {
    load: async () => (state.reachable ? new Map(entries) : 'unavailable'),
    async put(domain, cookies) {
      write()
      entries.set(domain, [...cookies])
    },
    async remove(domain) {
      write()
      entries.delete(domain)
    },
    loadStorage: async () => (state.reachable ? new Map(storage) : 'unavailable'),
    async putStorage(origin, items) {
      write()
      storage.set(origin, { ...items })
    },
    async removeStorage(origin) {
      write()
      storage.delete(origin)
    },
    async markUsed(site) {
      used.add(site)
    },
    async unmarkUsed(site) {
      used.delete(site)
    },
    async clear() {
      if (!state.reachable) return 'unavailable'
      entries.clear()
      storage.clear()
      used.clear()
      return 'cleared'
    },
    lost: reason => void state.lost.push(reason),
  }
  return { keep, entries, storage, used, state }
}

export function secretsFrom(table: ScriptedSecrets): SecretResolver {
  return async ({ reference, destination }) => {
    const secret = table[reference]
    if (secret === undefined) return { kind: 'refused', reason: 'no-secret' }
    return secret.destination === destination
      ? { kind: 'secret', text: secret.text, remembered: secret.remembered === true }
      : { kind: 'refused', reason: 'wrong-destination' }
  }
}
const NOT_FOUND: SitePage = {
  title: 'Not found',
  elements: [{ kind: 'heading', text: 'Not found' }],
}
const BLANK: SitePage = { title: '', elements: [] }
const WIDTH = 100

/** What a property test reads back to judge the instance by the model; `bad` names the rules seen broken. */
export type FakeObservation = Readonly<{
  live: number
  starting: number
  leaseHeld: number
  openPages: readonly ScopeKey[]
  bad: ReadonlySet<string>
}>

export type FakeBrowserBackend = Readonly<{
  backend: BrowserBackend
  lease: ProcessLease
  observe(): FakeObservation
  performed(): readonly ScopeKey[]
  nextLease(answer: 'held' | 'full' | 'unreachable'): void
  crash(): void
  setCookies(identity: ScopeKey, cookies: readonly BrowserCookie[]): void
  cookiesOf(identity: ScopeKey): readonly BrowserCookie[]
  failExports(on: boolean): void
  setStorage(identity: ScopeKey, origins: readonly BrowserStorageOrigin[]): void
  storageOf(identity: ScopeKey): readonly BrowserStorageOrigin[]
  trip(which: SeatTrip): void
  replace(): void
  /** Every page starts a new document that numbers its nodes as the old one did, as a new renderer process may. */
  renew(): void
  holdStarts(): () => void
  idleWindow<T>(run: () => T): T
  /** After this many more performed steps, the page that performs the last of them is on another site. */
  moveAfter(steps: number, origin: string): void
  /** Page actions wait until the returned function is called. */
  holdPerforms(): () => void
  typed(): readonly Readonly<{ scope: ScopeKey; text: string; secret: boolean }>[]
  points(): readonly Readonly<{ scope: ScopeKey } & Point>[]
  /** The person's side of each open page, in the order they were opened. */
  live(): readonly FakeLive[]
  /** The page opened as this one of them opens a window; false when it was not taken in. */
  openWindow(at: number): boolean
  reframe(name: string, origin: string): void
}>

type Listed = Exclude<SiteElement, { kind: 'canvas' | 'challenge' }>
const listed = (element: SiteElement): element is Listed =>
  element.kind !== 'canvas' && element.kind !== 'challenge'
const actionable = (element: Listed) => element.kind !== 'heading' && element.kind !== 'text'
const CANVAS_SHARE = 0.85

function roleOf(element: Listed): string {
  switch (element.kind) {
    case 'heading':
    case 'button':
    case 'link':
      return element.kind
    case 'textbox':
    case 'password':
      return 'textbox'
    case 'select':
      return 'combobox'
    case 'text':
      return 'paragraph'
  }
}
const nameOf = (element: Listed) => ('name' in element ? element.name : element.text)
type Found = { readonly index: number; readonly element: SiteElement | 'accept' }

class FakeMachine {
  readonly bad = new Set<string>()
  readonly pages = new Set<FakePage>()
  readonly tellers = new Set<(which: SeatTrip) => void>()
  live = 0
  starting = 0
  leaseHeld = 0
  answer: 'held' | 'full' | 'unreachable' = 'held'
  tripped: SeatTrip | undefined
  told = false
  opening = 0
  inIdle = false
  gate: Promise<void> | undefined
  performed: ScopeKey[] = []
  current: FakeDriver | undefined
  move: { left: number; origin: string } | undefined
  performs: Promise<void> | undefined
  failExports = false
  typed: { scope: ScopeKey; text: string; secret: boolean }[] = []
  points: ({ scope: ScopeKey } & Point)[] = []
  readonly frames = new Map<string, string>()
}

class FakePage extends FakePersonPage implements DriverPage {
  history = ['about:blank']
  private neverShown = false
  away: string | undefined
  at = 0
  generation = 0
  documents = 0
  values = new Map<number, string>()
  covered = false
  revealed = false
  closed = false
  events: PageEvent[] = []
  readonly identity: ScopeKey
  readonly driver: FakeDriver
  readonly machine: FakeMachine

  private readonly gate: () => boolean
  private readonly sent = new Set<Promise<unknown>>()

  constructor(identity: ScopeKey, driver: FakeDriver, machine: FakeMachine, gate: () => boolean) {
    super()
    this.identity = identity
    this.gate = gate
    this.driver = driver
    this.machine = machine
  }
  private check(): void {
    if (this.closed || !this.driver.up) throw new Error('the page is gone')
  }
  private enter(): void {
    this.check()
    if (!this.gate()) throw new Stopped('the gate is shut')
  }
  private page(): SitePage {
    const at = this.history[this.at] ?? ''
    return at === 'about:blank' ? BLANK : (BROWSER_TEST_SITE[at] ?? NOT_FOUND)
  }
  private fresh(): void {
    this.generation += 1
    this.documents += 1
    this.values = new Map()
    this.revealed = false
    this.covered = this.page().cover !== undefined
  }
  private shown(element: SiteElement): boolean {
    return !(element.kind === 'text' && element.later && !this.revealed)
  }
  private found(node: NodeId): Found | undefined {
    const index = node - this.generation * WIDTH
    const page = this.page()
    if (index === page.elements.length && page.cover !== undefined && this.covered)
      return { index, element: 'accept' }
    const element = index >= 0 && index < WIDTH ? page.elements[index] : undefined
    return element === undefined || !this.shown(element) ? undefined : { index, element }
  }
  async document() {
    this.enter()
    if (this.neverShown) throw new Error('this tab never showed a page')
    return String(this.documents)
  }
  async go(destination: { readonly url: string } | { readonly go: 'back' | 'forward' | 'reload' }) {
    this.enter()
    if ('url' in destination) {
      const url = new URL(destination.url)
      if (url.origin === FAKE_SILENT_ORIGIN) {
        this.neverShown = this.history.length === 1
        return 'failed' as const
      }
      this.neverShown = false
      this.away = url.origin === FAKE_SITE_ORIGIN ? undefined : url.origin
      this.history = [
        ...this.history.slice(0, this.at + 1),
        url.origin === FAKE_SITE_ORIGIN ? url.pathname : '/elsewhere',
      ]
      this.at = this.history.length - 1
    } else if (destination.go !== 'reload') {
      const to = this.at + (destination.go === 'back' ? -1 : 1)
      if (to < 0 || to >= this.history.length) return 'failed' as const
      this.at = to
    }
    this.fresh()
    return 'arrived' as const
  }
  async facts() {
    this.check()
    const origin = this.away ?? FAKE_SITE_ORIGIN
    return { url: `${origin}${this.history[this.at] ?? ''}`, title: this.page().title }
  }
  async tree() {
    this.enter()
    const base = this.generation * WIDTH
    const page = this.page()
    const nodes: TreeNode[] = page.elements.flatMap((element, index) =>
      listed(element) && this.shown(element)
        ? [
            {
              node: base + index,
              role: roleOf(element),
              name: nameOf(element),
              states: element.kind === 'button' && element.disabled ? ['disabled'] : [],
              value: this.values.get(index) ?? null,
              secret: element.kind === 'password',
              parent: null,
            },
          ]
        : [],
    )
    if (page.cover !== undefined && this.covered)
      nodes.push({
        node: base + page.elements.length,
        role: 'button',
        name: page.cover.accept,
        states: [],
        value: null,
        secret: false,
        parent: null,
      })
    return nodes
  }
  async alive(node: NodeId) {
    this.enter()
    return this.found(node) !== undefined
  }
  async frameOriginOf(node: NodeId) {
    this.enter()
    const found = this.found(node)
    if (found === undefined) return undefined
    const own = this.away ?? FAKE_SITE_ORIGIN
    if (found.element === 'accept' || !('name' in found.element)) return own
    const framed = 'frame' in found.element ? found.element.frame : undefined
    return this.machine.frames.get(found.element.name) ?? framed ?? own
  }
  async perform(action: DriverAction): Promise<DriverOutcome> {
    if (!this.gate()) return { kind: 'stopped' }
    const landing = this.land(action)
    const sent: Promise<unknown> = landing
      .catch(() => undefined)
      .then(() => void this.sent.delete(sent))
    this.sent.add(sent)
    return landing
  }
  private async land(action: DriverAction): Promise<DriverOutcome> {
    if (this.machine.performs !== undefined) await this.machine.performs
    this.check()
    this.machine.performed.push(this.identity)
    const { move } = this.machine
    if (move !== undefined && (move.left -= 1) === 0) {
      this.away = move.origin
      this.machine.move = undefined
    }
    if (action.do === 'press') return { kind: 'done' }
    if (action.do === 'scroll') return { kind: 'done' }
    if (action.do === 'point' || action.do === 'hover-point') {
      this.machine.points.push({ scope: this.identity, fx: action.fx, fy: action.fy })
      return { kind: 'done' }
    }
    const found = this.found(action.node)
    if (found === undefined) {
      this.machine.bad.add('stale')
      return { kind: 'unknown' }
    }
    if (action.do === 'hover') return { kind: 'done' }
    return this.performOn(found, action)
  }
  private async performOn(
    { element, index }: Found,
    action: Exclude<DriverAction, { do: 'press' | 'point' | 'hover-point' | 'hover' | 'scroll' }>,
  ): Promise<DriverOutcome> {
    if (element === 'accept') {
      this.covered = false
      return { kind: 'done' }
    }
    if (element.kind === 'button' && element.disabled) return { kind: 'disabled' }
    if (element.kind === 'button' && element.covered && this.covered)
      return {
        kind: 'obscured',
        by:
          (await this.tree()).find(
            node => node.node === this.generation * WIDTH + this.page().elements.length,
          ) ?? null,
      }
    if (action.do === 'fill') {
      if (element.kind !== 'textbox' && element.kind !== 'password') return { kind: 'unsuitable' }
      this.values.set(index, action.text)
      this.machine.typed.push({ scope: this.identity, text: action.text, secret: action.secret })
      return { kind: 'done' }
    }
    if (action.do === 'select') {
      if (element.kind !== 'select') return { kind: 'unsuitable' }
      if (!element.options.includes(action.option)) return { kind: 'no-option' }
      this.values.set(index, action.option)
      return { kind: 'done' }
    }
    if (element.kind === 'link') await this.go({ url: `${FAKE_SITE_ORIGIN}${element.href}` })
    if (element.kind === 'button' && element.action !== undefined) {
      if ('go' in element.action) await this.go({ url: `${FAKE_SITE_ORIGIN}${element.action.go}` })
      else
        this.events.push({
          kind: 'window-refused',
          url: `${FAKE_SITE_ORIGIN}${element.action.popup}`,
        })
    }
    return { kind: 'done' }
  }
  async appears(text: string) {
    this.enter()
    if (
      this.page().elements.some(
        element => element.kind === 'text' && element.later && element.text.includes(text),
      )
    )
      this.revealed = true
    return (await this.tree()).some(node => node.name.includes(text))
  }
  async text(scope: NodeId | null) {
    return (await this.tree())
      .filter(node => scope === null || node.node === scope)
      .map(node => node.name)
      .join('\n')
  }
  async picture(scope: NodeId | null, longSide: number) {
    this.enter()
    const [wide, high] = scope === null ? [64, 40] : [16, 8]
    const scale = Math.min(1, longSide / Math.max(wide, high))
    const width = Math.max(1, Math.round(wide * scale))
    const height = Math.max(1, Math.round(high * scale))
    return { width, height, bytes: scriptedScreenPng(width, height) }
  }
  async hit({ fy }: Point) {
    this.enter()
    const page = this.page()
    if (this.covered || page.elements.some(element => element.kind === 'canvas')) return null
    const rows = page.elements.flatMap((element, index) =>
      listed(element) && this.shown(element) ? [{ element, index }] : [],
    )
    const row = rows[Math.min(rows.length - 1, Math.floor(fy * rows.length))]
    return row === undefined || !actionable(row.element)
      ? null
      : this.generation * WIDTH + row.index
  }
  async canvasShare() {
    this.enter()
    return this.page().elements.some(element => element.kind === 'canvas') ? CANVAS_SHARE : 0
  }
  async challenge() {
    this.enter()
    const mark = this.page().elements.find(element => element.kind === 'challenge')
    return mark?.kind === 'challenge' ? mark.vendor : null
  }
  drain() {
    const drained = this.events
    this.events = []
    return drained
  }
  async still() {
    while (this.sent.size > 0) await Promise.allSettled(this.sent)
  }
  async halt() {}
  async close() {
    this.closed = true
    this.machine.pages.delete(this)
  }
}

class FakeDriver implements BrowserDriver {
  up = true
  readonly ended: Promise<void>
  private end: () => void = () => undefined
  private readonly machine: FakeMachine
  private readonly tell: (which: SeatTrip) => void

  constructor(machine: FakeMachine, tell: (which: SeatTrip) => void) {
    this.machine = machine
    this.tell = tell
    this.ended = new Promise<void>(resolve => {
      this.end = resolve
    })
  }
  die(): void {
    if (!this.up) return
    this.up = false
    this.machine.live -= 1
    this.machine.tellers.delete(this.tell)
    for (const page of this.machine.pages) if (page.driver === this) this.machine.pages.delete(page)
    if (this.machine.current === this) this.machine.current = undefined
    this.end()
  }
  async open(identity: ScopeKey, gate: () => boolean) {
    if (!this.up) throw new Error('the process is gone')
    this.machine.opening += 1
    await Promise.resolve()
    this.machine.opening -= 1
    if (!this.up) throw new Error('the process is gone')
    const page = new FakePage(identity, this, this.machine, gate)
    this.machine.pages.add(page)
    return page
  }
  opened: OpenedListener | undefined
  onOpened(listener: OpenedListener) {
    this.opened = listener
  }
  openWindow(opener: FakePage): boolean {
    let gate: (() => boolean) | undefined
    const page = new FakePage(opener.identity, this, this.machine, () => gate?.() ?? false)
    page.attended = true
    this.machine.pages.add(page)
    gate = this.opened?.(opener, page)
    if (gate === undefined) void page.close()
    return gate !== undefined
  }
  readonly cookies = new Map<ScopeKey, readonly BrowserCookie[]>()
  private readonly heard: ((identity: ScopeKey) => void)[] = []
  async forget(identity: ScopeKey) {
    this.cookies.delete(identity)
    this.storage.delete(identity)
  }
  async export(identity: ScopeKey) {
    if (this.machine.failExports) throw new Error('the export failed')
    return this.cookies.get(identity) ?? []
  }
  async import(identity: ScopeKey, cookies: readonly BrowserCookie[]) {
    this.cookies.set(identity, [...cookies])
  }
  onCookies(listener: (identity: ScopeKey) => void) {
    this.heard.push(listener)
  }
  readonly storage = new Map<ScopeKey, readonly BrowserStorageOrigin[]>()
  private readonly storageHeard: ((identity: ScopeKey) => void)[] = []
  async exportStorage(identity: ScopeKey) {
    if (this.machine.failExports) throw new Error('the export failed')
    return this.storage.get(identity) ?? []
  }
  async importStorage(identity: ScopeKey, origins: readonly BrowserStorageOrigin[]) {
    this.storage.set(
      identity,
      origins.map(each => ({ origin: each.origin, items: { ...each.items } })),
    )
  }
  onStorage(listener: (identity: ScopeKey) => void) {
    this.storageHeard.push(listener)
  }
  setStorage(identity: ScopeKey, origins: readonly BrowserStorageOrigin[]) {
    this.storage.set(identity, origins)
    for (const listener of this.storageHeard) listener(identity)
  }
  setCookies(identity: ScopeKey, cookies: readonly BrowserCookie[]) {
    this.cookies.set(identity, [...cookies])
    for (const listener of this.heard) listener(identity)
  }
  async stop() {
    if (this.machine.inIdle && this.machine.opening > 0) this.machine.bad.add('idle-cut')
    this.die()
  }
}

async function start(machine: FakeMachine, tell: (which: SeatTrip) => void, signal: AbortSignal) {
  if (machine.told) machine.bad.add('start-after-trip')
  if (machine.tripped !== undefined)
    return { unavailable: 'the seat of this machine was touched', tripped: machine.tripped }
  if (machine.leaseHeld === 0) machine.bad.add('no-lease')
  machine.starting += 1
  machine.tellers.add(tell)
  try {
    if (machine.gate !== undefined) await machine.gate
    if (signal.aborted) {
      machine.tellers.delete(tell)
      return { unavailable: 'aborted' }
    }
    machine.live += 1
    if (machine.live > 1) machine.bad.add('two-processes')
    const driver = new FakeDriver(machine, tell)
    machine.current = driver
    return driver
  } finally {
    machine.starting -= 1
  }
}

export function createFakeBrowserBackend(): FakeBrowserBackend {
  const machine = new FakeMachine()
  return {
    backend: { start: ({ tripped, signal }) => start(machine, tripped, signal) },
    lease: {
      async acquire() {
        if (machine.answer === 'held') machine.leaseHeld += 1
        return machine.answer
      },
      async release() {
        if (machine.leaseHeld === 0) machine.bad.add('released-twice')
        else machine.leaseHeld -= 1
      },
    },
    observe: () => ({
      live: machine.live,
      starting: machine.starting,
      leaseHeld: machine.leaseHeld,
      openPages: [...machine.pages].filter(page => page.driver.up).map(page => page.identity),
      bad: new Set(machine.bad),
    }),
    performed() {
      const drained = machine.performed
      machine.performed = []
      return drained
    },
    nextLease(answer) {
      machine.answer = answer
    },
    crash() {
      machine.current?.die()
    },
    setCookies(identity, cookies) {
      machine.current?.setCookies(identity, cookies)
    },
    cookiesOf: identity => machine.current?.cookies.get(identity) ?? [],
    setStorage(identity, origins) {
      machine.current?.setStorage(identity, origins)
    },
    storageOf: identity => machine.current?.storage.get(identity) ?? [],
    failExports(on) {
      machine.failExports = on
    },
    trip(which) {
      machine.tripped ??= which
      if (machine.tellers.size > 0) machine.told = true
      for (const tell of machine.tellers) tell(which)
    },
    replace() {
      for (const page of machine.pages) page.generation += 1
    },
    renew() {
      for (const page of machine.pages) page.documents += 1
    },
    holdStarts() {
      let open: () => void = () => undefined
      machine.gate = new Promise<void>(resolve => {
        open = resolve
      })
      return () => {
        machine.gate = undefined
        open()
      }
    },
    moveAfter(steps, origin) {
      machine.move = { left: steps, origin }
    },
    holdPerforms() {
      const held = Promise.withResolvers<void>()
      machine.performs = held.promise
      return () => {
        machine.performs = undefined
        held.resolve()
      }
    },
    idleWindow(run) {
      machine.inIdle = true
      try {
        return run()
      } finally {
        machine.inIdle = false
      }
    },
    points() {
      return [...machine.points]
    },
    typed() {
      const drained = machine.typed
      machine.typed = []
      return drained
    },
    live: () => [...machine.pages].map(page => page.live(page.identity)),
    openWindow(at) {
      const opener = [...machine.pages][at]
      return opener !== undefined && opener.driver.openWindow(opener)
    },
    reframe(name, origin) {
      machine.frames.set(name, origin)
    },
  }
}
