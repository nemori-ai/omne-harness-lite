import { Textarea } from '@omne-harness/ui-kit'
import { useRef, type CSSProperties, type ReactNode } from 'react'
import { changeBetween } from '../model/file-text.ts'
import type { EditorHands, PersonAt, TextPlace } from './code-editor.ts'

export type Code = Readonly<{
  name: string
  language: string
  isEditable: boolean
  wrapped: boolean
}>

/** The first row all in sight of a field that was scrolled. */
function eyeOf(field: HTMLTextAreaElement): PersonAt['eye'] {
  if (field.scrollTop === 0) return null
  const { left, top } = field.getBoundingClientRect()
  const row = Number.parseFloat(getComputedStyle(field).lineHeight)
  const y = top + ((row - (field.scrollTop % row)) % row) + row / 2
  const place = document.caretPositionFromPoint(left + 1, y)
  return place?.offsetNode === field ? { at: place.offset, y } : null
}

/** Beside the numbers of its lines, the folds and the signs that the editor will have. */
const besideGutters = (text: string): CSSProperties => {
  const digits = Math.max(2, String(text.split('\n').length).length)
  return {
    paddingInlineStart: `calc(${String(digits)}ch + 3 * var(--spacing) + 1em + var(--omne-space-inline))`,
  }
}

export type PlainField = TextPlace &
  Readonly<{
    /** Runs once no character is being composed. */
    whenSettled: (run: () => void) => void
    person: () => PersonAt
    draw: (text: string, code: Code) => ReactNode
  }>

/** The plain field that takes typing until the editor has loaded, and where the person was in it by then. */
export function usePlainField(hands: EditorHands): PlainField {
  const field = useRef<HTMLTextAreaElement>(null)
  const held = useRef('')
  const isComposing = useRef(false)
  const settled = useRef<() => void>(() => undefined)
  return {
    text: () => held.current,
    whenSettled: run => {
      if (isComposing.current) settled.current = run
      else run()
    },
    person: () => {
      const { current } = field
      if (current === null) return { selection: null, eye: null }
      const { selectionStart: from, selectionEnd: to } = current
      return {
        selection: document.activeElement === current ? { from, to } : null,
        eye: eyeOf(current),
      }
    },
    apply: splices => {
      const { current } = field
      if (current === null) return
      for (const { from, to, insert } of splices.toReversed())
        current.setRangeText(insert, from, to, 'preserve')
      held.current = current.value
    },
    draw: (text, { name, isEditable, wrapped }) => (
      <div className="omne-code-plain" data-wrapped={wrapped} style={besideGutters(text)}>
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
            const was = held.current
            held.current = value
            hands.typed([changeBetween(was, value)], was)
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
