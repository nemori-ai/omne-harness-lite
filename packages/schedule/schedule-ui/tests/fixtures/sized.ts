import { vi } from 'vitest'

/**
 * A stand-in for `ResizeObserver`, which lays nothing out here: it keeps what is watched, and says an element was laid
 * out at no size, or at some size, only when the test says so.
 */
export function stubSized() {
  const watched = new Map<Element, ResizeObserverCallback>()
  class StandIn {
    readonly #callback: ResizeObserverCallback
    readonly #mine = new Set<Element>()
    constructor(callback: ResizeObserverCallback) {
      this.#callback = callback
    }
    observe(element: Element): void {
      this.#mine.add(element)
      watched.set(element, this.#callback)
    }
    unobserve(element: Element): void {
      this.#mine.delete(element)
      watched.delete(element)
    }
    disconnect(): void {
      for (const element of this.#mine) watched.delete(element)
      this.#mine.clear()
    }
  }
  vi.stubGlobal('ResizeObserver', StandIn)
  const size = (width: number) => {
    for (const [target, callback] of watched)
      callback(
        [{ target, contentRect: { width, height: width } } as unknown as ResizeObserverEntry],
        {} as ResizeObserver,
      )
  }
  return { hide: () => size(0), show: () => size(100), watched: () => [...watched.keys()] }
}
