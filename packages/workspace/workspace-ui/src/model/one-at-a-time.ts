/** Runs one at a time. Asked again while one runs, it runs once more after it, however often it was asked. */
export function oneAtATime(run: () => Promise<void>): () => void {
  let state: 'idle' | 'running' | 'asked-again' = 'idle'
  const go = async (): Promise<void> => {
    do {
      state = 'running'
      await run()
    } while ((state as string) === 'asked-again')
    state = 'idle'
  }
  return () => {
    if (state === 'idle') void go()
    else state = 'asked-again'
  }
}
