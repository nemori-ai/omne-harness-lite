import type { DesktopScreen } from '@omne-harness/computer-contract'
export type { Cell } from './seat.ts'
import type { DesktopLive } from './live.ts'
import type { DesktopHands, HandAnswer, HandStep, Touch } from './hands.ts'
import { HandsLost } from './hands.ts'
import type { DesktopAccount, Kept } from './account.ts'
import type { KeptSide } from './sides.ts'
import type { DesktopGuard, GuardEvent } from './guard.ts'
import type { Timers } from './timers.ts'
import type {
  AppFacts,
  DesktopEyes,
  FileFacts,
  Readiness,
  SeenElement,
  ShownWindow,
  Whereabouts,
} from './eyes.ts'

export type ScriptedWindow = {
  id: string
  title: string
  elements: SeenElement[]
  site?: string
  onScreen?: boolean
  complete?: boolean
  building?: boolean
  asks?: boolean
  document?: string
  glance?: readonly number[]
  onAnotherDesktop?: boolean
}
export type ScriptedApp = {
  facts: AppFacts
  run: string | null
  windows: ScriptedWindow[]
  withheld?: boolean
  hangs?: boolean
  onFile?: (path: string) => ScriptedWindow[]
}

/** A desktop on paper: tests move its applications and windows about, and see what was asked of it. */
export type ScriptedDesktop = {
  readiness: Readiness
  apps: ScriptedApp[]
  personRests: boolean
  comesForward: boolean
  staged: 'staged' | 'in-place' | 'gone'
  personGives: boolean
  screens: readonly DesktopScreen[]
  /** What is on the screens beside the windows of the applications, such as the background or a box of the system. */
  around: ShownWindow[]
  files: Record<string, FileFacts>
  /** What comes between the question to start or to hand over and the system: whatever stops it answers `halted`. */
  opening: ((batch: string) => Promise<'halted' | void>) | undefined
  personAt: Whereabouts
  readonly asked: string[]
}

export const appFacts = (name: string, facts: Partial<AppFacts> = {}): AppFacts => ({
  key: `key.${name.toLowerCase()}`,
  name,
  version: '1',
  system: 'paper',
  category: null,
  opensWebAddresses: false,
  runsScripts: false,
  givesPasswords: false,
  part: null,
  ours: false,
  ...facts,
})

export const seen = (
  id: string,
  role: string,
  name: string,
  value: string | null = null,
): SeenElement => ({
  id,
  role,
  name,
  value,
  states: [],
  depth: 0,
})

const SCREEN: DesktopScreen = {
  id: '1',
  name: 'Paper',
  primary: true,
  pixels: { width: 2000, height: 1200 },
  scale: 2,
  origin: { x: 0, y: 0 },
}
const PLACE = {
  layer: 0,
  opacity: 1,
  shared: true,
  bounds: { x: 0, y: 0, width: 800, height: 600 },
} as const

export function scriptedDesktop(apps: ScriptedApp[]): ScriptedDesktop {
  return {
    readiness: { kind: 'ready', missing: [] },
    apps,
    personRests: true,
    comesForward: false,
    staged: 'staged',
    personGives: true,
    screens: [SCREEN],
    around: [],
    files: {},
    opening: undefined,
    personAt: null,
    asked: [],
  }
}

export type ScriptedLive = DesktopLive &
  Readonly<{
    asked: string[]
    answers: { watch: Awaited<ReturnType<DesktopLive['watch']>> }
    shows(window: string, picture: Readonly<{ number: number; alone?: boolean }>): void
    ends(window: string): void
  }>
export function scriptedLive(): ScriptedLive {
  let heard: Parameters<DesktopLive['listen']>[0] = () => undefined
  const asked: string[] = []
  const answers: ScriptedLive['answers'] = { watch: 'comes' }
  return {
    asked,
    answers,
    listen: hears => void (heard = hears),
    async watch(window, pixels) {
      asked.push(`watch ${window} ${String(pixels)}`)
      return answers.watch
    },
    async unwatch(window) {
      asked.push(`unwatch ${window}`)
    },
    seen: (window, picture) => void asked.push(`seen ${window} ${String(picture)}`),
    shows(window, { number, alone = false }) {
      const codec = alone ? 'avc1.42e01f' : null
      const bytes = new Uint8Array([number])
      heard(window, {
        kind: 'picture',
        picture: { number, codec, width: 80, height: 60, past: null, bytes },
      })
    },
    ends: window => heard(window, { kind: 'over' }),
  }
}

export function scriptedEyes(
  desktop: ScriptedDesktop,
  live: DesktopLive = scriptedLive(),
): DesktopEyes {
  const holding = (id: string) => {
    for (const app of desktop.apps)
      for (const window of app.windows)
        if (app.run !== null && window.id === id) return { app, window }
    return undefined
  }
  const under = (window: ScriptedWindow, id: string | null) => {
    if (id === null) return window.elements
    const at = window.elements.findIndex(element => element.id === id)
    if (at === -1) return undefined
    const { depth } = window.elements[at]!
    const after = window.elements.slice(at + 1).findIndex(element => element.depth <= depth)
    return window.elements.slice(at, after === -1 ? undefined : at + 1 + after)
  }
  const note = (what: string) => void desktop.asked.push(what)
  return {
    live,
    readiness: async () => desktop.readiness,
    async guide(permissions) {
      note(`guide ${permissions.join(' ')}`)
      if (desktop.personGives && desktop.readiness.kind === 'ready')
        desktop.readiness = { kind: 'ready', missing: [] }
      return desktop.readiness.kind === 'ready' ? desktop.readiness.missing : permissions
    },
    async apps() {
      return desktop.apps.map(({ facts, run }) => ({ app: facts, run }))
    },
    async windows(run) {
      const app = desktop.apps.find(each => each.run === run)
      if (app === undefined) return 'gone'
      if (app.withheld === true) return 'withheld'
      if (app.hangs === true) return 'no-answer'
      const listed = app.windows.filter(({ onAnotherDesktop }) => onAnotherDesktop !== true)
      return listed.map(({ id, title, onScreen = true, asks = false, document = null }) => ({
        id,
        title,
        width: 800,
        height: 600,
        onScreen,
        asks,
        document,
        number: `n${id}`,
      }))
    },
    mayBeThere: async (run, number) =>
      desktop.apps.some(
        app => app.run === run && app.windows.some(({ id }) => `n${id}` === number),
      ),
    whereabouts: async () => desktop.personAt,
    async site(id) {
      note(`site ${id}`)
      const found = holding(id)
      return found?.app.hangs === true ? null : (found?.window.site ?? null)
    },
    async look(id, element) {
      note(`look ${id}`)
      const found = holding(id)
      if (found?.app.hangs === true) return { kind: 'no-answer' }
      const elements = found && under(found.window, element)
      if (found === undefined || elements === undefined) return { kind: 'gone' }
      const { complete = true, building = false } = found.window
      return { kind: 'seen', elements, complete, building }
    },
    async glance(id) {
      return [...(holding(id)?.window.glance ?? [])]
    },
    async picture(id, of, longSide) {
      const element = typeof of === 'string' ? of : null
      note(`picture ${id}`)
      const found = holding(id)
      if (found === undefined || under(found.window, element) === undefined) return 'gone'
      if (found.app.withheld === true) return 'withheld'
      if (found.app.hangs === true) return 'no-answer'
      if (found.window.onScreen === false) return 'not-on-screen'
      if (found.window.building === true) return 'passwords-unsure'
      const image = {
        width: longSide,
        height: longSide / 2,
        mediaType: 'image/png',
        bytes: new Uint8Array([1]),
      } as const
      const whole = { x: 0, y: 0, width: 800, height: 400 }
      const part = typeof of === 'object' && of !== null ? of : whole
      return { image, part, window: [800, 600] }
    },
    screens: async () => desktop.screens,
    async shown() {
      note('shown')
      const theirs = desktop.apps.flatMap(({ facts, run, windows }) =>
        run === null
          ? []
          : windows
              .filter(({ onScreen = true }) => onScreen)
              .map(
                ({ id }) => ({ of: 'app', app: facts, run, window: `n${id}`, ...PLACE }) as const,
              ),
      )
      return [...desktop.around, ...theirs]
    },
    async frame(screen, { width, height }, windows) {
      note(`frame ${screen} ${windows.join(' ')}`.trim())
      if (!desktop.screens.some(({ id }) => id === screen)) return 'gone'
      return { png: new TextEncoder().encode(windows.join(' ')), width, height }
    },
    async start(key, batch) {
      if ((await desktop.opening?.(batch)) === 'halted') return 'halted'
      note(`start ${key}`)
      const app = desktop.apps.find(each => each.facts.key === key)
      if (app === undefined) return 'failed'
      if (!desktop.personRests) return 'person-here'
      app.run = `${key}#started`
      return { run: app.run, cameForward: desktop.comesForward }
    },
    async stage(run, asksForWindow) {
      note(`stage ${run}${asksForWindow ? '' : ' for a file'}`)
      return desktop.staged
    },
    file: async path => desktop.files[path] ?? 'gone',
    async openFile(key, { path, id }, batch) {
      if ((await desktop.opening?.(batch)) === 'halted') return 'halted'
      note(`open ${path} in ${key}`)
      const app = desktop.apps.find(each => each.facts.key === key)
      if (app === undefined) return 'failed'
      if (!desktop.personRests) return 'person-here'
      if (desktop.files[path]?.id !== id) return 'changed'
      app.run ??= `${key}#started`
      const shows = { id: `file:${path}`, title: path, elements: [], document: path }
      app.windows = app.onFile?.(path) ?? [...app.windows, shows]
      return { run: app.run, cameForward: desktop.comesForward }
    },
  }
}

/** Hands on paper: what a step does to the desktop is what the test says, else a field takes what is written into it. */
export type ScriptedHands = DesktopHands &
  Readonly<{
    did: HandStep[]
    halted: string[]
    used: string[]
    hears: (touch: Touch) => void
    touch: (what: string) => void
  }> & {
    takes: () => Promise<'done' | 'gone' | 'not-taken'>
    next: ((step: HandStep) => HandAnswer | 'lost' | 'late' | Promise<HandAnswer>) | undefined
  }
export function scriptedHands(desktop: ScriptedDesktop): ScriptedHands {
  const write = ({ at, text, where }: Extract<HandStep, { do: 'type' }>, id: string) => {
    const element = 'element' in at ? at.element : undefined
    for (const { windows } of desktop.apps)
      for (const window of windows.filter(one => one.id === id))
        window.elements = window.elements.map(one =>
          one.id === element
            ? { ...one, value: where === 'all' ? text : `${one.value ?? ''}${text}` }
            : one,
        )
  }
  let hear: (touch: Touch) => void = () => {}
  let last = { batch: '', number: 0 }
  const hands: ScriptedHands = {
    did: [],
    halted: [],
    used: [],
    takes: async () => 'done',
    next: undefined,
    hears: touch => hear(touch),
    touch: what => hear({ ...last, what }),
    touched: heard => void (hear = heard),
    async act({ window, step, batch, number, marks }) {
      last = { batch, number }
      hands.did.push(step)
      const place = marks && { at: [2500, 5000] as const }
      const answer = await hands.next?.(step)
      if (answer === 'lost' || answer === 'late') throw new HandsLost(answer === 'lost')
      if (answer !== undefined) return answer
      if (step.do !== 'type') return { kind: 'sent', kept: false, ...place }
      write(step, window)
      return { kind: 'sent', kept: step.finish !== 'stay', ...place }
    },
    async halt(batch) {
      hands.halted.push(batch)
    },
    async use(window, inputs) {
      hands.used.push([window, ...inputs.map(input => input.act)].join(' '))
      return hands.takes()
    },
    async leaves(window) {
      hands.used.push(`${window} left`)
    },
  }
  return hands
}

export function memoryAccount(windows: Record<string, string> = {}): DesktopAccount & {
  windows: typeof windows
  sides: Record<string, KeptSide>
  locks: Record<string, readonly string[]>
  ways: Record<string, string>
} {
  const sides: Record<string, KeptSide> = {}
  const ways: Record<string, string> = {}
  const locks: Record<string, readonly string[]> = {}
  return {
    windows,
    sides,
    locks,
    ways,
    read: async (): Promise<Kept> => ({
      windows: { ...windows },
      sides: { ...sides },
      locks: { ...locks },
      ways: Object.keys(ways),
    }),
    async way(way, touched) {
      if (touched === null) delete ways[way]
      else ways[way] = touched
      return true
    },
    async window(window, owner) {
      if (owner === null) delete windows[window]
      else windows[window] = owner
      return true
    },
    async side(window, side) {
      if (side === null) delete sides[window]
      else sides[window] = side
      return true
    },
    async lock(lock, owed) {
      if (owed === null) delete locks[lock]
      else locks[lock] = owed
      return true
    },
  }
}

export type ScriptedGuard = DesktopGuard & {
  readonly marks: Set<string>
  readonly box: Set<string>
  shown: Parameters<DesktopGuard['shows']>[0]
  press(lock: string): void
  lift(): void
  lose(): void
  come(): void
}
export function scriptedGuard(): ScriptedGuard {
  let hear: (event: GuardEvent) => void = () => {}
  const [marks, box] = [new Set<string>(), new Set<string>()]
  let there = false
  const come = () => {
    there = true
    for (const lock of box) marks.add(lock)
    hear({ kind: 'here', boxed: [...box] })
  }
  return {
    marks,
    box,
    shown: { windows: 0, apps: [], runs: [] },
    listen: heard => void (hear = heard),
    boxed: async () => box.size > 0,
    start: async () => {
      if (!there) come()
    },
    mark: async lock => void marks.add(lock),
    unbox: async lock => void box.delete(lock),
    async clear(lock) {
      box.delete(lock)
      marks.delete(lock)
    },
    shows(use) {
      this.shown = use
    },
    press(lock) {
      if (!there) come()
      box.add(lock)
      marks.add(lock)
      hear({ kind: 'pressed', lock })
    },
    lift: () => hear({ kind: 'lift', locks: [...marks] }),
    lose() {
      there = false
      marks.clear()
      hear({ kind: 'lost' })
    },
    come,
  }
}

/** Time that passes only as fast as the work asks for it, so nothing in a test waits. */
export function quickTimers(): Timers {
  let now = 0
  return {
    now: () => now,
    after(ms, then) {
      let on = true
      if (ms <= 1000)
        setImmediate(() => {
          if (!on) return
          now += ms
          then()
        })
      return () => void (on = false)
    },
  }
}

/** What a desktop needs to act, for a test that is about something else or wants the parts by themselves. */
export const scriptedActing = (desktop: ScriptedDesktop) => ({
  hands: scriptedHands(desktop),
  guard: scriptedGuard(),
  account: memoryAccount(),
  tell: async () => 'heard' as const,
  close: async () => true,
  timers: quickTimers(),
})
