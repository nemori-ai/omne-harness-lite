/** One window of one run of an application. Closed and opened again, it is another. */
export type WindowRef = string
/** One element as one look at one window found it. */
export type ElementRef = string

export type WindowInfo = Readonly<{
  window: WindowRef
  title: string
  width: number
  height: number
}>

export type ElementInfo = Readonly<{
  ref: ElementRef
  role: string
  name: string
  /** A password is never here: `PASSWORD_MASK` stands for it, however long it is. */
  value: string | null
  states: readonly string[]
  depth: number
}>

export const PASSWORD_MASK = '[password]'

/** How much of the window its structure tells. `building`: the application has only begun to give it. */
export type Reading = 'whole' | 'partial' | 'none' | 'building'

export type WindowFrame = Readonly<{
  window: WindowRef
  image: Readonly<{ width: number; height: number; mediaType: 'image/png'; bytes: Uint8Array }>
  takenAt: string
}>

/** What it took to open it: the application was started, or came to the front by itself before it was sent back. */
export type Launch = Readonly<{ started: boolean; cameForward: boolean }>

export type WindowBrief = Readonly<{
  app: string
  window: WindowInfo
  reading: Reading
  outline: readonly ElementInfo[]
  more: number
  frame: WindowFrame | null
  launch: Launch | null
}>

export type Found = Readonly<{
  window: WindowRef
  items: readonly ElementInfo[]
  more: number
  reading: Reading
}>

export type ReadPart = Readonly<{
  window: WindowRef
  what: 'text' | 'structure'
  content: string
  /** Where to go on; null at the end. */
  cursor: string | null
  reading: Reading
}>
