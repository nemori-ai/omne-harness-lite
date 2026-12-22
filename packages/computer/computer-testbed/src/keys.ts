import type { Line } from './log.ts'

export type KeyCount = Readonly<{
  sent: number
  arrived: number
  /** The places, among the keys the person typed, of those their window never got. */
  lost: readonly number[]
  /** What their window got that they did not type, or not in that place. */
  strange: readonly string[]
  latestMs: number
}>

const NS_PER_MS = 1e6
const charsOf = (line: Line): string => String(line['chars'])

/** Every key the person typed against every key their window got: the longest run of keys that kept their order arrived. */
export function countKeys(person: readonly Line[], window: readonly Line[]): KeyCount {
  const sent = person.filter(line => line.kind === 'typed')
  const got = window.filter(line => line.kind === 'key')
  const longest = longestFrom(sent.map(charsOf), got.map(charsOf))
  const lost: number[] = []
  const strange: string[] = []
  let latest = 0
  let [s, g] = [0, 0]
  while (s < sent.length || g < got.length) {
    const [key, arrival] = [sent[s], got[g]]
    if (key !== undefined && arrival !== undefined && charsOf(key) === charsOf(arrival)) {
      latest = Math.max(latest, arrival.t - key.t)
      s += 1
      g += 1
    } else if (
      arrival === undefined ||
      (key !== undefined && longest[s + 1]![g]! >= longest[s]![g + 1]!)
    ) {
      lost.push(s)
      s += 1
    } else {
      strange.push(charsOf(arrival))
      g += 1
    }
  }
  return {
    sent: sent.length,
    arrived: sent.length - lost.length,
    lost,
    strange,
    latestMs: latest / NS_PER_MS,
  }
}

/** For each pair of tails, how many keys they have in common in order. */
function longestFrom(sent: readonly string[], got: readonly string[]): readonly Uint32Array[] {
  const table = Array.from({ length: sent.length + 1 }, () => new Uint32Array(got.length + 1))
  for (let s = sent.length - 1; s >= 0; s -= 1)
    for (let g = got.length - 1; g >= 0; g -= 1)
      table[s]![g] =
        sent[s] === got[g]
          ? table[s + 1]![g + 1]! + 1
          : Math.max(table[s + 1]![g]!, table[s]![g + 1]!)
  return table
}
