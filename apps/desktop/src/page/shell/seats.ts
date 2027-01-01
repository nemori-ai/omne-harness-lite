import { useLayoutEffect, useState } from 'react'

export const BACK_SEAT = 'back'

/** The seats the shell puts down itself (the back's at priority 0); a module's seat is put down later and wins. */
const SHELL_SEATS: ReadonlySet<string> = new Set(['gate', 'home', BACK_SEAT])

/** A seat the figure can sit on: on the page, outside `[inert]`, with a box. */
function counts(seat: HTMLElement): boolean {
  if (!seat.isConnected || seat.closest('[inert]') !== null) return false
  const box = seat.getBoundingClientRect()
  return box.width >= 1 && box.height >= 1
}

/** The seat the figure sits on, picked as its store picks: a module's seat beats the shell's, the newest wins. */
export function activeSeat(root: ParentNode = document): HTMLElement | undefined {
  const seats = [...root.querySelectorAll<HTMLElement>('[data-figure-seat]')].filter(counts)
  return seats.findLast(seat => !SHELL_SEATS.has(seat.dataset['figureSeat'] ?? '')) ?? seats.at(-1)
}

const controlOf = (seat: HTMLElement | undefined): HTMLElement | null =>
  seat?.closest<HTMLElement>('button, a[href], [role="button"]') ?? null

/** The control the figure's seat stands in; none for the shell's own seat on the back. */
export const seatControl = (): HTMLElement | null => controlOf(activeSeat())

/** A press on the figure is a press on the control its seat stands in, or home from the shell's seat on the back. */
export function pressSeat(home: () => void): void {
  const seat = activeSeat()
  if (seat?.dataset['figureSeat'] === BACK_SEAT) home()
  else controlOf(seat)?.click()
}

const seatedHome = (): boolean => activeSeat()?.dataset['figureSeat'] === 'home'

/** Whether the figure sits at home: read after every render, and whenever a seat comes, goes or moves. */
export function useSeatedHome(): boolean {
  const [home, setHome] = useState(false)
  useLayoutEffect(() => setHome(seatedHome()))
  useLayoutEffect(() => {
    const read = (): void => setHome(seatedHome())
    const changed = new MutationObserver(read)
    changed.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['hidden', 'inert', 'data-width'],
    })
    window.addEventListener('resize', read)
    return () => {
      changed.disconnect()
      window.removeEventListener('resize', read)
    }
  }, [])
  return home
}
