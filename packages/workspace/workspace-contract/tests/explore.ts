import { hash } from 'node:crypto'

const keyOf = (state: object): string => hash('md5', JSON.stringify(state), 'binary')

/** Every state that some order of the steps leads to, breadth first: the first broken promise comes with the shortest way to it. */
export function explore<S extends object>(
  start: S,
  steps: readonly Readonly<{ name: string; take(state: S): S }>[],
  broken: (state: S) => string,
  most = 100_000,
): Readonly<{ states: readonly S[]; broken: string | null; way: readonly string[] }> {
  const known = new Set([keyOf(start)])
  const from: (readonly [number, string])[] = [[-1, '']]
  const states = [start]
  for (const [at, state] of states.entries())
    for (const { name, take } of steps) {
      const next = take(state)
      if (next === state) continue
      const reached = keyOf(next)
      if (known.has(reached)) continue
      known.add(reached)
      from.push([at, name])
      states.push(next)
      if (states.length > most) throw new Error(`more than ${most} states`)
      const what = broken(next)
      if (what === '') continue
      const way: string[] = []
      for (let each = states.length - 1; each > 0; each = from[each]![0])
        way.unshift(from[each]![1])
      return { states, broken: what, way }
    }
  return { states, broken: null, way: [] }
}
