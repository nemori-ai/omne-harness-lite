import type { Absence, AppKey, Permission, WindowFrame } from '@omne-harness/computer-contract'

/** Parts of the system itself that are treated by what they are, whatever they declare. */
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

/** One run of an application: started again, it is another. */
export type AppRun = Readonly<{ app: AppFacts; run: string | null }>

export type SeenWindow = Readonly<{
  /** Never given to another window, not even once these eyes were opened anew. */
  id: string
  title: string
  width: number
  height: number
  onScreen: boolean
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
  | Readonly<{ kind: 'gone' | 'withheld' }>

export type Readiness =
  | Readonly<{ kind: 'ready'; missing: readonly Permission[] }>
  | Readonly<{ kind: 'away'; because: Absence }>

/** The one program that touches the system. Every question may be asked again: none but `start` and `guide` does anything. */
export interface DesktopEyes {
  readiness(): Promise<Readiness>
  guide(permissions: readonly Permission[]): Promise<readonly Permission[]>
  apps(): Promise<readonly AppRun[]>
  windows(run: string): Promise<readonly SeenWindow[] | 'gone' | 'withheld'>
  /** Where the page in it comes from, and nothing else of the window; null when it cannot be told. */
  site(window: string): Promise<string | null>
  look(window: string, under: string | null): Promise<Look>
  picture(
    window: string,
    under: string | null,
    longSide: number,
  ): Promise<WindowFrame['image'] | 'gone' | 'withheld' | 'not-on-screen'>
  /** Starts it once the person's hands rest, and sends it back when it comes forward. */
  start(
    app: AppKey,
    waitMs: number,
  ): Promise<Readonly<{ run: string; cameForward: boolean }> | 'person-here' | 'failed'>
}
