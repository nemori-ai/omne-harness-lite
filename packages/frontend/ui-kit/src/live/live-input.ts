type HeldKey = 'Shift' | 'Control' | 'Alt' | 'Meta'
type At = Readonly<{ at: Readonly<{ x: number; y: number }>; held?: readonly HeldKey[] }>
export type LiveInput =
  | (Readonly<{ act: 'move' }> & At)
  | (Readonly<{ act: 'down' | 'up'; button: 'left' | 'right'; clicks: number }> & At)
  | (Readonly<{ act: 'wheel'; up?: number; down?: number; left?: number; right?: number }> & At)
  | Readonly<{ act: 'key'; key: string }>
  | Readonly<{ act: 'text' | 'compose' | 'paste'; text: string }>
type Wheel = Extract<LiveInput, { act: 'wheel' }>

export const LIVE_SHARE = 10_000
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
const PRINTED = /^[ -*,-~]$/u

type Modifiers = Readonly<Record<'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey', boolean>>
export type LiveKey = Modifiers & Readonly<{ key: string }>
type Spot = Readonly<{ clientX: number; clientY: number }>
type Box = Readonly<{ left: number; top: number; width: number; height: number }>

const heldIn = (event: Modifiers): HeldKey[] => [
  ...(event.ctrlKey ? (['Control'] as const) : []),
  ...(event.altKey ? (['Alt'] as const) : []),
  ...(event.shiftKey ? (['Shift'] as const) : []),
  ...(event.metaKey ? (['Meta'] as const) : []),
]

const share = (at: number, from: number, whole: number): number =>
  whole <= 0 ? 0 : Math.min(LIVE_SHARE, Math.max(0, Math.round(((at - from) / whole) * LIVE_SHARE)))

export function pointed(event: Spot & Modifiers, box: Box): At {
  const held = heldIn(event)
  const at = {
    x: share(event.clientX, box.left, box.width),
    y: share(event.clientY, box.top, box.height),
  }
  return held.length === 0 ? { at } : { at, held }
}

export function wheeled(
  event: Spot & Modifiers & Readonly<{ deltaX: number; deltaY: number; deltaMode: number }>,
  box: Box,
  scale: number,
): Wheel {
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

export function keyed(event: LiveKey): LiveInput | null {
  const { key } = event
  const asked = event.metaKey || event.ctrlKey
  if (asked && key.toLowerCase() === 'v') return null
  if (NAMED.has(key) || (asked && key.length === 1))
    return { act: 'key', key: [...heldIn(event), key].join('+') }
  if (key.length !== 1 || event.altKey) return null
  return PRINTED.test(key) ? { act: 'key', key } : { act: 'text', text: key }
}
