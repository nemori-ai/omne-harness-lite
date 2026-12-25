import type { ActStep } from './acting.ts'

/** A window an agent has or looks at, as the person sees it in omne. `window` and `app` are names of the holder, to act by. */
export type PersonWindow = Readonly<{
  window: string
  scope: string
  app: Readonly<{ run: string; name: string; locked: boolean }>
  title: string
  /** The agent is at it, or was a moment ago. */
  busy: boolean
  hold: PersonHoldView
}>
/** `asked`: the agent asked for it on a card, that waits still. */
export type PersonHoldView =
  | Readonly<{ holder: 'agent'; locked: boolean }>
  | Readonly<{ holder: 'person'; locked: boolean; operating: boolean; asked: boolean }>
export type PersonDesktop = Readonly<{ locked: boolean; windows: readonly PersonWindow[] }>

export type GivenWindow = Readonly<{ app: string; title: string; name: string }>
export type LockAt = Readonly<{ window: string }> | Readonly<{ app: string }>
export type HandedBack = Readonly<{ token: string; did: 'done' | 'cannot' }>

/** What whoever watches a window sees of it. The pictures are for a person alone: no model gets one, and none is kept; `dark`: the system does not let omne take them. */
export type WindowSight =
  | Readonly<{ kind: 'held'; hold: PersonHoldView }>
  | Readonly<{ kind: 'face'; title: string; onScreen: boolean }>
  | Readonly<{ kind: 'dark' }>
  | Readonly<{ kind: 'picture'; picture: WindowPicture }>
  | (Readonly<{ kind: 'agent' }> & AgentStep)
/** A step the agent takes and where in the window it lands, in ten thousandths of its sides, as is how far a picture goes past it. `sent`: nothing was seen of it. */
export type AgentStep = Readonly<{
  step: ActStep['do']
  at: Readonly<{ x: number; y: number }>
  end: 'going' | 'done' | 'sent' | 'unknown'
}>
export type PastWindow = Readonly<{ left: number; top: number; right: number; bottom: number }>
export type WindowPicture = Readonly<{
  number: number
  codec: string | null
  width: number
  height: number
  past: PastWindow | null
  bytes: Uint8Array
}>
/** `over`: nothing more comes by this watch, because the window is `closed`, or the watch `broke` and another may do. */
export type WindowSights = Readonly<{
  sights: readonly WindowSight[]
  over: 'closed' | 'broke' | null
}>
