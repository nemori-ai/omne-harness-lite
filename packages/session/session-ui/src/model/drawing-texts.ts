import { isRecord, textOf, type Plain } from './plain.ts'

/** A text a result holds for the drawing of its tool to read: no words of it are shown as they are. */
export type DrawingText = Readonly<{ block: string; text: string }>

export const RESULT_VIEW_BLOCK = 'omne.result-view'
/** The ids of the texts an app reads and draws begin so; words of an author have ids of their own. */
const DRAWN_IDS = 'omne.'

function drawingTextOf(block: Plain): DrawingText | undefined {
  if (!isRecord(block) || block['kind'] !== 'text' || !isRecord(block['visibility'])) return
  const [id, text] = [textOf(block['id']), textOf(block['text'])]
  const isDrawn = id?.startsWith(DRAWN_IDS) === true && id !== RESULT_VIEW_BLOCK
  return isDrawn && text !== undefined && block['visibility']['toModel'] === false
    ? { block: id, text }
    : undefined
}

/** Keeps a block for the drawing of the result it stands in; false for a block that is not for it. */
export function keptForDrawing(block: Plain, result: { forDrawing?: DrawingText[] }): boolean {
  const text = drawingTextOf(block)
  if (text !== undefined) (result.forDrawing ??= []).push(text)
  return text !== undefined
}
