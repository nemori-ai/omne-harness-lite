import { EditorView } from '@codemirror/view'
import { act, fireEvent, screen } from '@testing-library/react'
import { chipsBetween, type Pointed } from '../../src/model/words.ts'
import { carry } from '../../src/view/carried-words.ts'

export const field = (): HTMLElement => screen.getByRole('combobox', { name: '输入消息' })

function editor(): EditorView {
  const found = EditorView.findFromDOM(field())
  if (found === null) throw new Error('nothing to write in')
  return found
}

/** What is written: the words, with nothing that is only drawn. */
export const written = (): string => editor().state.doc.toString()
export const caret = (): readonly [number, number] => {
  const { from, to } = editor().state.selection.main
  return [from, to]
}
export const choose = (from: number, to = from): void =>
  act(() => editor().dispatch({ selection: { anchor: from, head: to } }))

/** The person types this where anything was written before; the caret stands after it. */
export const type = (text: string): void =>
  act(() =>
    editor().dispatch({
      changes: { from: 0, to: editor().state.doc.length, insert: text },
      selection: { anchor: text.length },
      userEvent: 'input.type',
    }),
  )

export const typeAtEnd = (text: string): void =>
  act(() => {
    const { length } = editor().state.doc
    editor().dispatch({
      changes: { from: length, insert: text },
      selection: { anchor: length + text.length },
      userEvent: 'input.type',
    })
  })

/** Points at something where the caret is, as every way of pointing does. */
export function point(...pointed: readonly Pointed[]): void {
  const carried = chipsBetween(written().slice(0, caret()[0]), pointed, '')
  const kept: Record<string, string> = {}
  carry({ setData: (kind: string, data: string) => (kept[kind] = data) } as never, carried)
  const clipboardData = { files: [], getData: (kind: string) => kept[kind] ?? '' }
  act(() => void fireEvent.paste(field(), { clipboardData }))
}
