/** Where a person was in the tree of one place: what stood open, and the row at the top of what they saw. */
export type TreePlace = Readonly<{
  expanded: readonly string[]
  top: Readonly<{ path: string; below: number }> | null
}>

export interface TreeMemory {
  read(place: string): TreePlace
  write(place: string, now: Partial<TreePlace>): void
}

export type TextStore = Pick<Storage, 'getItem' | 'setItem'>

const KEY = 'omne.workspace.tree-places'
const PLACES_KEPT = 50
const WRITE_AFTER_MS = 400
const NOWHERE: TreePlace = { expanded: [], top: null }

type Kept = readonly (readonly [string, TreePlace])[]

const isPlace = (value: unknown): value is TreePlace => {
  if (typeof value !== 'object' || value === null) return false
  const { expanded, top } = value as {
    expanded?: unknown
    top?: { path?: unknown; below?: unknown }
  }
  return (
    Array.isArray(expanded) &&
    expanded.every(path => typeof path === 'string') &&
    (top === null || (typeof top?.path === 'string' && typeof top.below === 'number'))
  )
}

function remembered(store: () => TextStore): Kept {
  try {
    const read: unknown = JSON.parse(store().getItem(KEY) ?? '[]')
    return Array.isArray(read)
      ? read.filter(each => Array.isArray(each) && typeof each[0] === 'string' && isPlace(each[1]))
      : []
  } catch {
    return []
  }
}

/** Kept on this device for the places last looked at. Without a store it is kept as long as the page. */
export function treeMemory(store?: () => TextStore): TreeMemory {
  const places = new Map(store === undefined ? [] : remembered(store))
  let timer: ReturnType<typeof setTimeout> | undefined
  const keep = (): void => {
    clearTimeout(timer)
    timer = undefined
    try {
      store?.().setItem(KEY, JSON.stringify([...places].slice(-PLACES_KEPT)))
    } catch {
      /* The tree still works on a device that keeps nothing. */
    }
  }
  return {
    read: place => places.get(place) ?? NOWHERE,
    write(place, now) {
      const next = { ...(places.get(place) ?? NOWHERE), ...now }
      places.delete(place)
      places.set(place, next)
      // The window may go right after a click; a scroll says too much to be written each time.
      if (now.expanded !== undefined) keep()
      else timer ??= setTimeout(keep, WRITE_AFTER_MS)
    },
  }
}
