export type SlideWheelSample = Readonly<{
  deltaX: number
  deltaY: number
  deltaMode: number
  ctrlKey: boolean
  metaKey: boolean
  time: number
}>
export type SlideWheelState = Readonly<{
  last: number | null
  direction: -1 | 0 | 1
  distance: number
  consumed: boolean
}>
/** Pixel wheel events have no gesture-ended signal; a quiet gap separates momentum bursts. */
export const SLIDE_WHEEL_GAP_MS = 220
export const SLIDE_WHEEL_THRESHOLD_PX = 40
export const emptySlideWheel = (): SlideWheelState => ({
  last: null,
  direction: 0,
  distance: 0,
  consumed: false,
})

export function slideWheel(
  state: SlideWheelState,
  event: SlideWheelSample,
): Readonly<{
  state: SlideWheelState
  handled: boolean
  step: -1 | 0 | 1
}> {
  if (
    event.ctrlKey ||
    event.metaKey ||
    !Number.isFinite(event.deltaX) ||
    !Number.isFinite(event.deltaY) ||
    !Number.isFinite(event.time) ||
    Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
    ![0, 1, 2].includes(event.deltaMode)
  )
    return { state, handled: false, step: 0 }
  const direction = event.deltaY > 0 ? 1 : -1
  if (event.deltaMode !== 0) return { state: emptySlideWheel(), handled: true, step: direction }
  const fresh =
    state.last === null || event.time - state.last > SLIDE_WHEEL_GAP_MS || event.time < state.last
  const current = fresh ? emptySlideWheel() : state
  const distance =
    current.direction === direction
      ? Math.min(SLIDE_WHEEL_THRESHOLD_PX, current.distance + Math.abs(event.deltaY))
      : Math.min(SLIDE_WHEEL_THRESHOLD_PX, Math.abs(event.deltaY))
  const turn = !current.consumed && distance >= SLIDE_WHEEL_THRESHOLD_PX
  return {
    state: { last: event.time, direction, distance, consumed: current.consumed || turn },
    handled: true,
    step: turn ? direction : 0,
  }
}

export function slideAfterWheel(at: number, count: number, step: -1 | 0 | 1): number {
  return Math.max(0, Math.min(Math.max(0, count - 1), at + step))
}
