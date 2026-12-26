import { EditorView } from '@codemirror/view'
import { act, screen } from '@testing-library/react'

export const field = (): HTMLElement => screen.getByRole('textbox', { name: '输入消息' })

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
