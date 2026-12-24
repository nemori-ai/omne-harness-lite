import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** A press outside the bubble and its controls folds it; inside is judged by the React tree, so a portal it opened counts. */
export function usePressElsewhere(
  on: boolean,
  controls: readonly RefObject<HTMLElement | null>[],
  fold: () => void,
): () => void {
  const inside = useRef(false)
  const folding = useRef(fold)
  const exempt = useRef(controls)
  useLayoutEffect(() => {
    folding.current = fold
    exempt.current = controls
  })
  useEffect(() => {
    if (!on) return undefined
    const begin = (): void => {
      inside.current = false
    }
    const end = (event: PointerEvent): void => {
      const path = event.composedPath()
      const onControl = exempt.current.some(
        ({ current }) => current !== null && path.includes(current),
      )
      if (inside.current || onControl) return
      folding.current()
    }
    document.addEventListener('pointerdown', begin, true)
    document.addEventListener('pointerdown', end)
    return () => {
      document.removeEventListener('pointerdown', begin, true)
      document.removeEventListener('pointerdown', end)
    }
  }, [on])
  return useCallback(() => {
    inside.current = true
  }, [])
}
