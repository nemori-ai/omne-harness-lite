export type Slot = Readonly<{
  index: number
  /** Whoever still runs in it holds it: it goes to another only once everybody let go. */
  hold(): () => void
}>
export type Slots = Readonly<{ take(): Slot | undefined; taken(): number }>

/** The lowest that is free goes first, so that what was made ready for one is used again. */
export function createSlots(capacity: number): Slots {
  const holders: (number | undefined)[] = Array.from({ length: capacity })
  return Object.freeze({
    taken: () => holders.filter(count => count !== undefined).length,
    take() {
      const index = holders.findIndex(count => count === undefined)
      if (index < 0) return undefined
      holders[index] = 0
      return {
        index,
        hold() {
          holders[index] = (holders[index] ?? 0) + 1
          let isHeld = true
          return () => {
            if (!isHeld) return
            isHeld = false
            const left = (holders[index] ?? 1) - 1
            holders[index] = left === 0 ? undefined : left
          }
        },
      }
    },
  })
}
