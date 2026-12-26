import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

const SETTLED_MS = 80
export type LiveRoom = Readonly<{ width: number; height: number; pixels: number }>

export function useLiveRoom(
  stage: RefObject<HTMLElement | null>,
  onRoom: (room?: LiveRoom) => void,
): number {
  const [width, setWidth] = useState(0)
  const told = useRef(onRoom)
  told.current = onRoom
  useLayoutEffect(() => {
    const element = stage.current
    if (element === null) return undefined
    let later: ReturnType<typeof setTimeout> | undefined
    const tell = () => {
      const { clientWidth: width, clientHeight: height } = element
      const seen = width * height > 0 && document.visibilityState === 'visible'
      const pixels = Math.round(width * window.devicePixelRatio)
      told.current(seen ? { width, height, pixels } : undefined)
    }
    const changed = () => {
      setWidth(element.clientWidth)
      clearTimeout(later)
      later = setTimeout(tell, SETTLED_MS)
    }
    setWidth(element.clientWidth)
    tell()
    const observer = new ResizeObserver(changed)
    observer.observe(element)
    document.addEventListener('visibilitychange', tell)
    return () => {
      clearTimeout(later)
      observer.disconnect()
      document.removeEventListener('visibilitychange', tell)
    }
  }, [stage])
  return width
}
