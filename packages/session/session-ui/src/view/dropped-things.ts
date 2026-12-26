import { pointedOf } from '../model/kept-words.ts'
import type { Plain } from '../model/plain.ts'
import { POINTED_DRAG } from '../model/pointing-desk.ts'
import type { Pointed } from '../model/words.ts'

export const isPointedDrag = (data: DataTransfer | null): boolean =>
  data?.types.includes(POINTED_DRAG) === true

export function droppedThings(data: DataTransfer | null): readonly Pointed[] {
  try {
    const things: unknown = JSON.parse(data?.getData(POINTED_DRAG) ?? '')
    return Array.isArray(things) ? things.flatMap(each => pointedOf(each as Plain) ?? []) : []
  } catch {
    return []
  }
}
