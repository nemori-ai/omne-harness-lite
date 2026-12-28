type Reading<E, S> = { list: readonly E[]; through: number; so: S }

/** Lists cut from one that only grows: `tip` is how far the longest of them reaches, `kin` how far the lists of
 *  another line are known to hold the same entries. It holds none of the lists, and names other lines by number. */
type Line = { readonly name: number; tip: number; readonly kin: Map<number, number> }
const lines = new WeakMap<object, Readonly<{ line: Line; length: number }>>()
const MOST_KIN = 64
let named = 0

function lineOf(list: readonly unknown[]): Line | undefined {
  const known = lines.get(list)
  return known?.length === list.length ? known.line : undefined
}

function akin(line: Line, name: number, through: number): void {
  const known = line.kin.get(name) ?? 0
  line.kin.delete(name)
  line.kin.set(name, Math.max(known, through))
  if (line.kin.size > MOST_KIN) line.kin.delete(line.kin.keys().next().value!)
}

/** A line that parts from another: what the other shares with its kin up to there, this one shares too. */
function parting(from: Line | undefined, tip: number): Line {
  const line: Line = { name: (named += 1), tip, kin: new Map() }
  if (from === undefined) return line
  for (const [name, through] of from.kin) akin(line, name, Math.min(through, tip))
  akin(line, from.name, tip)
  akin(from, line.name, tip)
  return line
}

/** Two lists of one line with the entries after `before`: only the longest may grow, or two lines would share a tip. */
function joins(before: readonly unknown[], list: readonly unknown[]): void {
  let line = lineOf(before)
  if (line === undefined || line.tip !== before.length) {
    line = parting(line, before.length)
    lines.set(before, { line, length: before.length })
  }
  line.tip = list.length
  lines.set(list, { line, length: list.length })
}

/** The list with more entries after its own: a reader of the shorter one knows the longer goes on from it. */
export function grownBy<E>(list: readonly E[], added: readonly E[]): E[] {
  const grown = [...list, ...added]
  joins(list, grown)
  return grown
}

/** Whether the list goes on from the first `through` entries of the one read before: the same objects, in the same
 *  places. Lists known to be of one line are not compared, those of two lines only past what they are known to share. */
export function goesOn<E>(before: readonly E[], through: number, list: readonly E[]): boolean {
  if (through > list.length) return false
  if (before === list) return true
  const last = through - 1
  if (through > 0 && (before[last] !== list[last] || before[0] !== list[0])) return false
  const [mine, its] = [lineOf(before), lineOf(list)]
  const isIn = through <= before.length
  if (mine !== undefined && mine === its && isIn) return true
  const shared = mine === undefined || its === undefined || !isIn ? 0 : mine.kin.get(its.name)
  for (let at = shared ?? 0; at < through; at += 1) if (before[at] !== list[at]) return false
  if (through === before.length && its === undefined) joins(before, list)
  else if (mine !== undefined && its !== undefined && isIn) {
    akin(mine, its.name, through)
    akin(its, mine.name, through)
  }
  return true
}

/** What a list that only grows comes to, taken up where it was last read. The answer goes on growing: keep a copy. */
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
