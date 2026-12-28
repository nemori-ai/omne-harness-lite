import type { CopiesFrame } from './answering.ts'

export type CopiesEnd =
  | Readonly<{ kind: 'aborted' | 'unavailable' | 'uncertain' }>
  | Readonly<{ kind: 'ended'; reason: 'denied' | 'unavailable' }>

type Listener = Readonly<{ hear(frame: CopiesFrame): void; end(why: CopiesEnd): void }>

/** One frame on opening, as the service gives it, and one for each change. */
export function createObserving() {
  const listeners = new Set<Listener>()

  async function* observe(
    _asked: unknown,
    { signal }: Readonly<{ signal: AbortSignal }>,
  ): AsyncGenerator<CopiesFrame, CopiesEnd> {
    const waiting: CopiesFrame[] = [{ kind: 'changed' }]
    let over: CopiesEnd | null = null
    let wake = () => {}
    const listener: Listener = {
      hear: frame => (waiting.push(frame), wake()),
      end: why => ((over ??= why), wake()),
    }
    const abort = () => listener.end({ kind: 'aborted' })
    listeners.add(listener)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    try {
      for (;;) {
        if (over !== null) return over
        const frame = waiting.shift()
        if (frame === undefined) await new Promise<void>(resolve => (wake = resolve))
        else yield frame
      }
    } finally {
      signal.removeEventListener('abort', abort)
      listeners.delete(listener)
    }
  }

  return {
    observe,
    observers: () => listeners.size,
    tell: (source?: string) => {
      const frame = { kind: 'changed', ...(source !== undefined && { source }) } as const
      for (const { hear } of listeners) hear(frame)
    },
    end: (why: CopiesEnd) => {
      for (const { end } of listeners) end(why)
    },
  }
}
