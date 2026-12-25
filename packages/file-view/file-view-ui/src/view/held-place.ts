import type { EditorView } from '@codemirror/view'

/** A place in the text, and how far down the window the middle of its row stands. */
export type HeldPlace = Readonly<{ at: number; y: number }>

const middle = ({ top, bottom }: Readonly<{ top: number; bottom: number }>): number =>
  (top + bottom) / 2

/** The line to keep where it is on the screen: that of the caret while it is in sight, else the first one all in sight. */
export function heldPlace(view: EditorView): HeldPlace | null {
  const sight = view.scrollDOM.getBoundingClientRect()
  const placeOf = (at: number): HeldPlace | null => {
    const place = view.coordsAtPos(at)
    return place === null || place.top < sight.top || place.bottom > sight.bottom
      ? null
      : { at, y: middle(place) }
  }
  const caret = view.hasFocus ? placeOf(view.state.selection.main.head) : null
  if (caret !== null) return caret
  const first = view.lineBlockAtHeight(sight.top - view.documentTop)
  for (const block of [first, view.lineBlockAt(Math.min(first.to + 1, view.state.doc.length))]) {
    const seen = placeOf(block.to)
    if (seen !== null) return seen
  }
  return null
}

/** Has what was dispatched drawn at once: a key pressed before the next frame would find the lines elsewhere. */
export function drawNow(view: EditorView): void {
  view.requestMeasure()
  view.coordsAtPos(0)
}

/** Scrolls until a place stands where it did. One far off is first drawn there. */
export function hold(view: EditorView, { at, y }: HeldPlace): void {
  for (let turn = 0; turn < 2; turn += 1) {
    drawNow(view)
    const place = view.coordsAtPos(at)
    view.scrollDOM.scrollTop +=
      (place === null ? view.documentTop + view.lineBlockAt(at).top : middle(place)) - y
  }
}
