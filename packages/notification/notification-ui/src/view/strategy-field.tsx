import { Field, fieldHintId, Input } from '@omne-harness/ui-kit'
import { useState, type JSX } from 'react'

export type DraftFieldProps<T> = Readonly<{
  id: string
  label: string
  /** The value as the pane shows it now. */
  text: string
  /** What the typed text means, or null when it has the wrong shape. */
  parse: (text: string) => T | null
  /** What the field says when the typed text has the wrong shape. */
  wrong: string
  onCommit: (value: T) => void
}>

function Draft<T>({ id, label, text, parse, wrong, onCommit }: DraftFieldProps<T>): JSX.Element {
  const [draft, setDraft] = useState(text)
  const [error, setError] = useState(false)
  const commit = () => {
    const value = parse(draft)
    setError(value === null)
    if (value !== null && draft.trim() !== text) onCommit(value)
  }
  return (
    <Field id={id} label={label} {...(error ? { hint: wrong } : {})}>
      <Input
        id={id}
        value={draft}
        aria-invalid={error}
        {...(error ? { 'aria-describedby': fieldHintId(id) } : {})}
        onChange={event => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') commit()
        }}
      />
    </Field>
  )
}

/** A typed value sent only when the field is left or Enter is pressed, and only in the right shape. */
export function DraftField<T>(props: DraftFieldProps<T>): JSX.Element {
  return <Draft key={props.text} {...props} />
}
