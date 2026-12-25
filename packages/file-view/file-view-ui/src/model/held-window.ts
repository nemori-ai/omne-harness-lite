type Leaving = Pick<Window, 'addEventListener' | 'removeEventListener'>

/** Has the window ask before it is closed, for as long as something in it is kept nowhere else. */
export function heldUntilKept(window: Leaving, isAllKept: () => boolean): () => void {
  const hold = (event: BeforeUnloadEvent): void => {
    if (!isAllKept()) event.preventDefault()
  }
  window.addEventListener('beforeunload', hold)
  return () => window.removeEventListener('beforeunload', hold)
}
