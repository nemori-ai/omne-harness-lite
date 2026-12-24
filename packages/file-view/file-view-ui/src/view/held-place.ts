import type { EditorView } from '@codemirror/view'

/** The line to keep where it is on the screen: that of the caret while it is in sight, else the first one all in sight. */
export function heldPlace(view: EditorView): Readonly<{ at: number; top: number }> | null {
  const sight = view.scrollDOM.getBoundingClientRect()
  const topOf = (at: number): number | null => {
    const place = view.coordsAtPos(at)
    return place === null || place.top < sight.top || place.bottom > sight.bottom
      ? null
      : place.top - sight.top
  }
  const { head } = view.state.selection.main
  const top = view.hasFocus ? topOf(head) : null
  if (top !== null) return { at: head, top }
  const first = view.lineBlockAtHeight(sight.top - view.documentTop)
  for (const block of [first, view.lineBlockAt(Math.min(first.to + 1, view.state.doc.length))]) {
    const seen = topOf(block.to)
    if (seen !== null) return { at: block.to, top: seen }
  }
  return null
}

/** Has what was dispatched drawn at once: a key pressed before the next frame would find the lines elsewhere. */
export function drawNow(view: EditorView): void {
  view.requestMeasure()
  view.coordsAtPos(0)
}

/** Scrolls until a place stands as far under the top of the editor as it did. One far off is first drawn there. */
export function hold(view: EditorView, { at, top }: Readonly<{ at: number; top: number }>): void {
  for (let turn = 0; turn < 2; turn += 1) {
    drawNow(view)
    const now = view.coordsAtPos(at)?.top ?? view.documentTop + view.lineBlockAt(at).top
    view.scrollDOM.scrollTop += now - view.scrollDOM.getBoundingClientRect().top - top
  }
}
