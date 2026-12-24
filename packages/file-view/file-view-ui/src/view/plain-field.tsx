import { Textarea } from '@omne-harness/ui-kit'
import { useRef, type ReactNode } from 'react'
import { changeBetween, type Splice } from '../model/file-text.ts'
import type { EditorHands } from './code-editor.ts'

export type Code = Readonly<{
  name: string
  language: string
  isEditable: boolean
  wrapped: boolean
}>

/** The plain field that takes typing until the editor has loaded, and what the person was doing in it by then. */
export function usePlainField(hands: EditorHands) {
  const field = useRef<HTMLTextAreaElement>(null)
  const held = useRef('')
  const isComposing = useRef(false)
  const settled = useRef<() => void>(() => undefined)
  return {
    field,
    /** Runs once no character is being composed. */
    whenSettled: (run: () => void): void => {
      if (isComposing.current) settled.current = run
      else run()
    },
    typing: () => {
      const { current } = field
      if (current === null || document.activeElement !== current) return null
      return {
        from: current.selectionStart,
        to: current.selectionEnd,
        scrollTop: current.scrollTop,
      }
    },
    apply: (splices: readonly Splice[]): void => {
      const { current } = field
      if (current === null) return
      for (const { from, to, insert } of splices.toReversed())
        current.setRangeText(insert, from, to, 'preserve')
      held.current = current.value
    },
    draw: (text: string, { name, isEditable, wrapped }: Code): ReactNode => (
      <div className="omne-code-plain" data-wrapped={wrapped}>
        <Textarea
          ref={(node: HTMLTextAreaElement | null) => {
            if (node !== null && field.current === null) held.current = node.value
            field.current = node
          }}
          aria-label={name}
          defaultValue={text}
          readOnly={!isEditable}
          spellCheck={false}
          onInput={({ currentTarget: { value } }) => {
            const change = changeBetween(held.current, value)
            held.current = value
            hands.typed([change])
          }}
          onCompositionStart={() => {
            isComposing.current = true
            hands.composing(true)
          }}
          onCompositionEnd={() =>
            setTimeout(() => {
              isComposing.current = false
              hands.composing(false)
              settled.current()
            })
          }
        />
      </div>
    ),
  }
}

export type PlainField = ReturnType<typeof usePlainField>
