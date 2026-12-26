import { reachable } from '@omne-harness/ui-kit'
import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { Words } from '../model/words.ts'
import { WordsEditor, type WordsDress, type WordsHooks } from './words-editor.ts'

/** Whether a person can reach it now: it stands on the page and nothing holds it back. */
export const isReachable = (field: RefObject<WordsEditor | null>): boolean =>
  reachable(field.current?.element)

type WordsFieldProps = WordsHooks &
  WordsDress &
  Readonly<{ field: RefObject<WordsEditor | null>; start: Words }>

/** Where the message is written. It keeps the words itself; whoever draws it is told of each change. */
export function WordsField({ field, start, marks, ghost, attributes, ...hooks }: WordsFieldProps) {
  const place = useRef<HTMLDivElement>(null)
  const latest = useRef(hooks)
  latest.current = hooks
  const first = useRef(start)
  useLayoutEffect(() => {
    if (place.current === null) return undefined
    const editor = new WordsEditor(
      place.current,
      {
        changed: (...told) => latest.current.changed(...told),
        composing: on => latest.current.composing(on),
        pressed: event => latest.current.pressed(event),
        carried: things => latest.current.carried?.(things),
        full: why => latest.current.full?.(why),
        exchanged: now => latest.current.exchanged?.(now),
        asked: (...asked) => latest.current.asked?.(...asked),
      },
      first.current,
    )
    field.current = editor
    return () => {
      field.current = null
      editor.close()
    }
  }, [field])
  useLayoutEffect(() => field.current?.dress({ marks, ghost, attributes }))
  return <div className="omne-words" ref={place} />
}
