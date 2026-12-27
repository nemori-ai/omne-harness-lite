import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { BlockRead } from '../patterns/read-block.tsx'
import { Again, timeout } from './again.ts'

const AGAIN_MS = 5_000

export class Heard {
  #times = 0
  #holders = 0
  #hearing: AbortController | null = null
  readonly #listeners = new Set<() => void>()
  readonly #open: (signal: AbortSignal) => AsyncIterable<unknown>
  readonly #again: Again

  constructor(open: (signal: AbortSignal) => AsyncIterable<unknown>, schedule = timeout) {
    this.#open = open
    this.#again = new Again(AGAIN_MS, schedule)
  }

  getTimes = (): number => this.#times
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  retain = (): (() => void) => {
    this.#holders += 1
    if (this.#holders === 1) void this.#hear()
    let held = true
    return () => {
      if (!held) return
      held = false
      this.#holders -= 1
      if (this.#holders > 0) return
      this.#hearing?.abort()
      this.#hearing = null
      this.#again.stop()
    }
  }
  now = (): void => this.#again.now()

  async #hear(): Promise<void> {
    const controller = new AbortController()
    this.#hearing = controller
    try {
      for await (const _said of this.#open(controller.signal)) {
        if (controller.signal.aborted) break
        this.#again.came()
        this.#times += 1
        for (const listener of this.#listeners) listener()
      }
    } catch {}
    if (controller.signal.aborted || this.#holders === 0) return
    this.#again.later(() => void this.#hear())
  }
}

export function useReadAgain<T>(
  heard: Heard,
  load: () => Promise<BlockRead<T>>,
): readonly [BlockRead<T>, () => void] {
  const times = useSyncExternalStore(heard.subscribe, heard.getTimes)
  useEffect(() => heard.retain(), [heard])
  const [asked, setAsked] = useState(0)
  const [read, setRead] = useState<BlockRead<T>>({ kind: 'reading' })
  const loading = useRef(load)
  loading.current = load
  useEffect(() => {
    let live = true
    void loading.current().then(value => {
      if (live) setRead(value)
    })
    return () => {
      live = false
    }
  }, [times, asked])
  const again = () => {
    heard.now()
    setAsked(count => count + 1)
  }
  return [read, again] as const
}
