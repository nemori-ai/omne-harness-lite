import { deadline } from '../deadline.ts'

type Waiter = Readonly<{ admit(): void }>
type Place = { inside: number; waiting: Set<Waiter> }

/** Lets so many in at a time for each key, in the order they came. */
export type Queue = Readonly<{
  /** Undefined when not every key was free in time. */
  enter(keys: readonly string[], waitMs: number): Promise<(() => void) | undefined>
}>

export function createQueue(most: number): Queue {
  const places = new Map<string, Place>()

  function leave(key: string): void {
    const place = places.get(key)
    if (place === undefined) return
    const [next] = place.waiting
    if (next !== undefined) {
      place.waiting.delete(next)
      next.admit()
    } else if (--place.inside === 0) places.delete(key)
  }

  function enterOne(key: string, waitMs: number): Promise<boolean> {
    const place = places.get(key) ?? { inside: 0, waiting: new Set<Waiter>() }
    places.set(key, place)
    if (place.inside < most) {
      place.inside++
      return Promise.resolve(true)
    }
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        place.waiting.delete(waiter)
        resolve(false)
      }, waitMs)
      const waiter: Waiter = {
        admit() {
          clearTimeout(timer)
          resolve(true)
        },
      }
      place.waiting.add(waiter)
    })
  }

  return {
    async enter(keys, waitMs) {
      const left = deadline(waitMs)
      const inside: string[] = []
      const leaveAll = () => {
        for (const key of inside.splice(0)) leave(key)
      }
      // In one order, so that two who want the same keys never wait for each other.
      for (const key of [...keys].sort()) {
        if (!(await enterOne(key, left()))) {
          leaveAll()
          return undefined
        }
        inside.push(key)
      }
      return leaveAll
    },
  }
}
