import { useEffect, useRef } from 'react'

type Reader = Readonly<{ read(): void; leave(): void }>

/** One read at a time: asked again while one is in flight, it reads once more after it, however often it was asked. */
function readerOf<T>(ask: () => Promise<T>, told: (answer: T | undefined) => void): Reader {
  let state: 'resting' | 'reading' | 'owed' | 'left' = 'resting'
  const start = (): void => {
    state = 'reading'
    const ended = (answer: T | undefined): void => {
      if (state === 'left') return
      const isOwed = state === 'owed'
      state = 'resting'
      told(answer)
      if (isOwed) start()
    }
    ask().then(ended, () => ended(undefined))
  }
  return {
    read() {
      if (state === 'resting') start()
      else if (state === 'reading') state = 'owed'
    },
    leave() {
      state = 'left'
    },
  }
}

/** Reads what `ask` asks for, and again whenever `changes` does; another `ask` is another thing to read, and what the one before still answers is dropped. */
export function useRereading<T>(
  ask: (() => Promise<T>) | undefined,
  told: (answer: T | undefined) => void,
  changes: string,
): void {
  const reader = useRef<Reader | undefined>(undefined)
  const tell = useRef(told)
  tell.current = told
  useEffect(() => {
    if (ask === undefined) return
    const made = readerOf(ask, answer => tell.current(answer))
    reader.current = made
    return () => {
      made.leave()
      reader.current = undefined
    }
  }, [ask])
  useEffect(() => reader.current?.read(), [ask, changes])
}
