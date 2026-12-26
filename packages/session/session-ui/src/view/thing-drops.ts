import { useContext, type DragEvent } from 'react'
import { droppedThings, isPointedDrag } from './dropped-things.ts'
import { PointingContext } from './mention-picker.tsx'

/** Takes what is dragged from where things stand, wherever on the card it is dropped. */
export function useThingDrops() {
  const pointing = useContext(PointingContext)
  return {
    onDragOver: (event: DragEvent) => {
      if (isPointedDrag(event.dataTransfer)) event.preventDefault()
    },
    onDrop: (event: DragEvent) => {
      const things = droppedThings(event.dataTransfer)
      if (things.length === 0) return
      event.preventDefault()
      pointing?.point(things)
    },
  }
}
