import { vi } from 'vitest'

export const SHOWN_HEIGHT = 640

/** No layout here: every element is on show, and a list that scrolls is as high as `SHOWN_HEIGHT`. */
export function stubSight() {
  const watched = new Map<Element, (seen: boolean) => void>()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      readonly told: (entries: readonly { isIntersecting: boolean }[]) => void
      constructor(told: (entries: readonly { isIntersecting: boolean }[]) => void) {
        this.told = told
      }
      observe(element: Element): void {
        watched.set(element, seen => this.told([{ isIntersecting: seen }]))
        this.told([{ isIntersecting: true }])
      }
      disconnect(): void {}
    },
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  )
  const scrolls = (element: HTMLElement) => element.classList.contains('workspace-files-rows')
  for (const side of ['offsetHeight', 'clientHeight'] as const)
    vi.spyOn(HTMLElement.prototype, side, 'get').mockImplementation(function (this: HTMLElement) {
      return scrolls(this) ? SHOWN_HEIGHT : 0
    })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    const all = this.querySelector<HTMLElement>('.workspace-files-all')
    return all === null ? 0 : Number.parseFloat(all.style.height)
  })
  return {
    see: (seen: boolean) => {
      for (const tell of watched.values()) tell(seen)
    },
  }
}
