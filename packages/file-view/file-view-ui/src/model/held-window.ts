import type { DraftMarks } from './draft-shelf.ts'

type Leaving = Pick<Window, 'addEventListener' | 'removeEventListener'>

/** Has the window ask before it is closed, for as long as a draft is nowhere but in it. */
export function heldWhileOnlyHere(window: Leaving, { read }: Pick<DraftMarks, 'read'>): () => void {
  const hold = (event: BeforeUnloadEvent): void => {
    if ([...read().values()].includes('only-here')) event.preventDefault()
  }
  window.addEventListener('beforeunload', hold)
  return () => window.removeEventListener('beforeunload', hold)
}
