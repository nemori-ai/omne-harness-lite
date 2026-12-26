import type { WatchedInstance } from './file-watch.ts'
import type { TextStore } from './tree-memory.ts'

const KEY = 'omne.workspace.convention-places'
export const PLACES_KEPT = 200
export const PLACE_MOST_BYTES = 4 * 1024

type Kept = readonly (readonly [place: string, words: string])[]

export interface ConventionPlaces {
  read(at: WatchedInstance, directory: string): string | null
  /** False when it is too long, and what was kept before stays. */
  keep(at: WatchedInstance, directory: string, words: string): boolean
}

const isKept = (each: unknown): each is Kept[number] =>
  Array.isArray(each) && each.length === 2 && each.every(part => typeof part === 'string')

function keptIn(store: () => TextStore): Kept {
  try {
    const read: unknown = JSON.parse(store().getItem(KEY) ?? '[]')
    return Array.isArray(read) ? read.filter(isKept) : []
  } catch {
    return []
  }
}

const placeOf = ({ tenant, workspace, instance }: WatchedInstance, directory: string): string =>
  JSON.stringify([tenant, workspace, instance, directory])

/** Where a person was in the directories they last looked at by their conventions, on this device. Without a store it is
 * kept as long as the page. */
export function conventionPlaces(store?: () => TextStore): ConventionPlaces {
  const places = new Map(store === undefined ? [] : keptIn(store))
  return {
    read: (at, directory) => places.get(placeOf(at, directory)) ?? null,
    keep(at, directory, words) {
      if (new TextEncoder().encode(words).byteLength > PLACE_MOST_BYTES) return false
      const place = placeOf(at, directory)
      places.delete(place)
      places.set(place, words)
      for (const oldest of [...places.keys()].slice(0, -PLACES_KEPT)) places.delete(oldest)
      try {
        store?.().setItem(KEY, JSON.stringify([...places]))
      } catch {
        /* It is still known until the page goes. */
      }
      return true
    },
  }
}
