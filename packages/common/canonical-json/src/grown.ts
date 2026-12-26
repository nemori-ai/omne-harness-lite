type Reading<E, S> = { list: readonly E[]; through: number; so: S }

/** Whether the list goes on from the first `through` entries of the one read before: the same objects, in the same places. */
export function goesOn<E>(before: readonly E[], through: number, list: readonly E[]): boolean {
  if (through > list.length) return false
  if (before === list) return true
  for (let at = 0; at < through; at += 1) if (before[at] !== list[at]) return false
  return true
}

/**
 * What a list that only grows comes to: a reading adds the entries that came since the last one of the same entries.
 * The answer is this function's own and grows with the list: read it at once, keep a copy.
 */
export function overGrowing<E extends object, S, C = void>(
  start: () => S,
  add: (so: S, entry: E, at: number, context: C) => void,
): (list: readonly E[], context: C) => S {
  const readings = new WeakMap<E, Reading<E, S>>()
  return (list, context) => {
    const [first] = list
    if (first === undefined) return start()
    const held = readings.get(first)
    const reading =
      held !== undefined && goesOn(held.list, held.through, list)
        ? held
        : { list, through: 0, so: start() }
    readings.delete(first)
    for (let at = reading.through; at < list.length; at += 1)
      add(reading.so, list[at]!, at, context)
    reading.list = list
    reading.through = list.length
    readings.set(first, reading)
    return reading.so
  }
}
