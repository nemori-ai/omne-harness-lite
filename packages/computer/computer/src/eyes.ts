import type {
  Absence,
  AppKey,
  DesktopScreen,
  Permission,
  ScreenPart,
  WindowFrame,
} from '@omne-harness/computer-contract'

export type SystemPart = 'settings' | 'automation' | 'secrets' | 'authorization'

export type AppFacts = Readonly<{
  key: AppKey
  name: string
  category: string | null
  opensWebAddresses: boolean
  runsScripts: boolean
  givesPasswords: boolean
  part: SystemPart | null
  ours: boolean
}>

export type AppRun = Readonly<{ app: AppFacts; run: string | null }>

export type SeenWindow = Readonly<{
  asks?: boolean
  /** Never given to another window, not even once these eyes were opened anew. */
  id: string
  title: string
  width: number
  height: number
  onScreen: boolean
  number: string
}>

/** Whose a window on the screen is. `system`: the screen itself, such as its background; `notices`: the messages of other
 * applications; `unknown-system`: a program that shows itself only now and then; `nobody`: a program without an app. */
type Owner =
  | Readonly<{ of: 'app'; app: AppFacts; run: string | null }>
  | Readonly<{ of: 'system' | 'notices' | 'unknown-system' | 'nobody' }>
export type ShownWindow = Owner &
  Readonly<{
    window: string
    layer: number
    opacity: number
    shared: boolean
    bounds: ScreenPart
  }>

export type SeenElement = Readonly<{
  id: string
  role: string
  name: string
  value: string | null
  states: readonly string[]
  depth: number
}>

export type Look =
  | Readonly<{
      kind: 'seen'
      elements: readonly SeenElement[]
      complete: boolean
      building: boolean
    }>
  | Readonly<{ kind: 'gone' | 'withheld' | 'no-answer' }>

export type PictureKept = 'gone' | 'withheld' | 'not-on-screen' | 'passwords-unsure' | 'no-answer'

export type Readiness =
  | Readonly<{ kind: 'ready'; missing: readonly Permission[] }>
  | Readonly<{ kind: 'away'; because: Absence }>

/** The one program that touches the system. Every question may be asked again: none but `start` and `guide` does anything. */
export interface DesktopEyes {
  readiness(): Promise<Readiness>
  guide(permissions: readonly Permission[]): Promise<readonly Permission[]>
  apps(): Promise<readonly AppRun[]>
  windows(run: string): Promise<readonly SeenWindow[] | 'gone' | 'withheld' | 'no-answer'>
  site(window: string): Promise<string | null>
  look(window: string, under: string | null): Promise<Look>
  picture(
    window: string,
    under: string | null,
    longSide: number,
  ): Promise<WindowFrame['image'] | PictureKept>
  screens(): Promise<readonly DesktopScreen[]>
  shown(): Promise<readonly ShownWindow[]>
  /** A part of a screen with these windows alone: one that came up since is not in it. */
  frame(
    screen: string,
    part: ScreenPart,
    windows: readonly string[],
  ): Promise<Readonly<{ png: Uint8Array; width: number; height: number }> | 'gone'>
  /** Starts it once the person's hands rest, and sends it back when it comes forward. */
  start(
    app: AppKey,
    waitMs: number,
  ): Promise<Readonly<{ run: string; cameForward: boolean }> | 'person-here' | 'failed' | 'locked'>
}
