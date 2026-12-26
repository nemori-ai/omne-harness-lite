import type { WindowRef } from './windows.ts'

/** A way of acting nobody uses any more for it touched what the person had; without an `app` it is off in every application. */
export type WayOff = Readonly<{ way: string; app: Readonly<{ key: string; name: string }> | null }>

/** What an agent has of the desktop now. `stopped`: the person stopped it in every application. */
export type DesktopStanding = Readonly<{
  stopped: boolean
  windows: readonly Readonly<{
    window: WindowRef
    app: string
    holder: 'agent' | 'person'
    locked: 'window' | 'app' | null
  }>[]
}>
