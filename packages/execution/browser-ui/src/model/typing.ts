import type { BrowserInput } from '@omne-harness/browser-protocol'

const SHARE = 10_000
const LINE = 16
const NAMED = new Set([
  'Enter',
  'Tab',
  'Backspace',
  'Escape',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
])

type Held = NonNullable<Extract<BrowserInput, { act: 'move' }>['held']>
type Modifiers = Readonly<
  Record<'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey', boolean> & { key?: string }
>
type Spot = Readonly<{ clientX: number; clientY: number }>
type Box = Readonly<{ left: number; top: number; width: number; height: number }>

const heldIn = (event: Modifiers): Held => [
  ...(event.ctrlKey ? (['Control'] as const) : []),
  ...(event.altKey ? (['Alt'] as const) : []),
  ...(event.shiftKey ? (['Shift'] as const) : []),
  ...(event.metaKey ? (['Meta'] as const) : []),
]

const share = (at: number, from: number, whole: number): number =>
  whole <= 0 ? 0 : Math.min(SHARE, Math.max(0, Math.round(((at - from) / whole) * SHARE)))

/** Where in the view a pointer is, with the keys held down there. */
export function pointed(event: Spot & Modifiers, box: Box) {
  const held = heldIn(event)
  const at = {
    x: share(event.clientX, box.left, box.width),
    y: share(event.clientY, box.top, box.height),
  }
  return held.length === 0 ? { at } : { at, held }
}

/** How far a wheel turned, in pixels of the page shown at so many of the screen's for one of its own. */
export function wheeled(
  event: Spot & Modifiers & Readonly<{ deltaX: number; deltaY: number; deltaMode: number }>,
  box: Box,
  scale: number,
): Extract<BrowserInput, { act: 'wheel' }> {
  const unit = event.deltaMode === 0 ? 1 : LINE
  const [x, y] = [event.deltaX, event.deltaY].map(delta => Math.round((delta * unit) / scale))
  const way = (by: number | undefined, less: string, more: string) =>
    by === undefined || by === 0 ? {} : { [by < 0 ? less : more]: Math.abs(by) }
  return {
    act: 'wheel',
    ...pointed(event, box),
    ...way(y, 'up', 'down'),
    ...way(x, 'left', 'right'),
  }
}

/** What a key says to the page; null for one that is left to the field it is typed in, as an input method needs. */
export function keyed(event: Modifiers & Readonly<{ key: string }>): BrowserInput | null {
  const { key } = event
  const asked = event.metaKey || event.ctrlKey
  if (asked && key.toLowerCase() === 'v') return null
  if (event.metaKey && key.toLowerCase() === 'r') return { act: 'reload' }
  if (NAMED.has(key) || (asked && key.length === 1))
    return { act: 'key', key: [...heldIn(event), key].join('+') }
  if (key.length !== 1 || event.altKey) return null
  // A page hears a key it can name; `+` joins the names of keys, so it goes as a character.
  return PRINTED.test(key) ? { act: 'key', key } : { act: 'text', text: key }
}

const PRINTED = /^[ -*,-~]$/u
const HOST = /^(?:localhost|[\w-]+(?:\.[\w-]+)+)(?::\d+)?(?:[/?#].*)?$/iu
const LOCAL = /^(?:localhost|127\.)/iu
const SEARCH = 'https://www.bing.com/search?q='

/** The address of what a person typed: an address as it is, the name of a site made whole, anything else looked for. */
export function addressOf(typed: string): string {
  const text = typed.trim()
  if (/^https?:\/\//iu.test(text)) return text
  if (HOST.test(text)) return `${LOCAL.test(text) ? 'http' : 'https'}://${text}`
  return SEARCH + encodeURIComponent(text)
}
