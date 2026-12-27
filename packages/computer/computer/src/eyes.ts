import type { Glance } from './waiting.ts'
import type {
  Absence,
  AppKey,
  DesktopScreen,
  Permission,
  ScreenPart,
  WindowFrame,
} from '@omne-harness/computer-contract'
import type { DesktopLive } from './live.ts'

export type SystemPart = 'settings' | 'automation' | 'secrets' | 'authorization'

export type AppFacts = Readonly<{
  key: AppKey
  name: string
  version: string
  system: string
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
  id: string
  title: string
  width: number
  height: number
  onScreen: boolean
  number: string
  document: string | null
}>

export type Whereabouts = Readonly<{ run: string; number: string; idleMs: number }> | null

export type FileFacts = Readonly<{
  path: string
  id: string
  types: readonly string[]
  opener: AppFacts | null
}>
export type Start = Readonly<{ run: string; cameForward: boolean }>
export type NotStarted = 'person-here' | 'failed' | 'locked' | 'halted'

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

/** `part`: what of the window is in it, in the points of the window; `window`: how large that was. */
export type Picture = Readonly<{
  image: WindowFrame['image']
  part: ScreenPart
  window: readonly [width: number, height: number]
}>
export type PictureKept = 'gone' | 'withheld' | 'not-on-screen' | 'passwords-unsure' | 'no-answer'

export type Readiness =
  | Readonly<{ kind: 'ready'; missing: readonly Permission[] }>
  | Readonly<{ kind: 'away'; because: Absence }>

/** The one program that touches the system. All may be asked again but `start`, `openFile` and `guide`, which do something. */
export interface DesktopEyes {
  readonly live: DesktopLive
  readiness(): Promise<Readiness>
  guide(permissions: readonly Permission[]): Promise<readonly Permission[]>
  apps(): Promise<readonly AppRun[]>
  windows(run: string): Promise<readonly SeenWindow[] | 'gone' | 'withheld' | 'no-answer'>
  mayBeThere(run: string, number: string): Promise<boolean>
  whereabouts(): Promise<Whereabouts>
  site(window: string): Promise<string | null>
  look(window: string, under: string | null): Promise<Look>
  /** Of the whole window, of one element, or of a part of it in its points. */
  picture(
    window: string,
    of: string | ScreenPart | null,
    longSide: number,
  ): Promise<Picture | PictureKept>
  /** Empty where it cannot be seen now. */
  glance(window: string): Promise<Glance>
  screens(): Promise<readonly DesktopScreen[]>
  shown(): Promise<readonly ShownWindow[]>
  /** A part of a screen with these windows alone: one that came up since is not in it. */
  frame(
    screen: string,
    part: ScreenPart,
    windows: readonly string[],
  ): Promise<Readonly<{ png: Uint8Array; width: number; height: number }> | 'gone'>
  /** Starts it where nobody looks, and sends it back when it comes forward. */
  start(app: AppKey, batch: string, waitMs: number): Promise<Start | NotStarted>
  stage(run: string, asksForWindow: boolean): Promise<'staged' | 'in-place' | 'gone' | 'no-answer'>
  file(path: string): Promise<FileFacts | 'gone'>
  openFile(
    app: AppKey,
    file: Readonly<Pick<FileFacts, 'path' | 'id'>>,
    batch: string,
    waitMs: number,
  ): Promise<Start | NotStarted | 'changed'>
}
