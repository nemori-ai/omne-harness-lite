import type { DesktopScreen } from '@omne-harness/computer-contract'
import type { AppFacts, DesktopEyes, Readiness, SeenElement, ShownWindow } from './eyes.ts'

export type ScriptedWindow = {
  id: string
  title: string
  elements: SeenElement[]
  site?: string
  onScreen?: boolean
  complete?: boolean
  building?: boolean
}
export type ScriptedApp = {
  facts: AppFacts
  run: string | null
  windows: ScriptedWindow[]
  withheld?: boolean
  hangs?: boolean
}

/** A desktop on paper: tests move its applications and windows about, and see what was asked of it. */
export type ScriptedDesktop = {
  readiness: Readiness
  apps: ScriptedApp[]
  personRests: boolean
  comesForward: boolean
  personGives: boolean
  screens: readonly DesktopScreen[]
  /** What is on the screens beside the windows of the applications, such as the background or a box of the system. */
  around: ShownWindow[]
  readonly asked: string[]
}

export const appFacts = (name: string, facts: Partial<AppFacts> = {}): AppFacts => ({
  key: `key.${name.toLowerCase()}`,
  name,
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
    personGives: true,
    screens: [SCREEN],
    around: [],
    asked: [],
  }
}

export function scriptedEyes(desktop: ScriptedDesktop): DesktopEyes {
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
      return app.windows.map(({ id, title, onScreen = true }) => ({
        id,
        title,
        width: 800,
        height: 600,
        onScreen,
        number: `n${id}`,
      }))
    },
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
    async picture(id, element, longSide) {
      note(`picture ${id}`)
      const found = holding(id)
      if (found === undefined || under(found.window, element) === undefined) return 'gone'
      if (found.app.withheld === true) return 'withheld'
      if (found.app.hangs === true) return 'no-answer'
      if (found.window.onScreen === false) return 'not-on-screen'
      if (found.window.building === true) return 'passwords-unsure'
      return {
        width: longSide,
        height: longSide / 2,
        mediaType: 'image/png',
        bytes: new Uint8Array([1]),
      }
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
    async start(key) {
      note(`start ${key}`)
      const app = desktop.apps.find(each => each.facts.key === key)
      if (app === undefined) return 'failed'
      if (!desktop.personRests) return 'person-here'
      app.run = `${key}#started`
      return { run: app.run, cameForward: desktop.comesForward }
    },
  }
}
