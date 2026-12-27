/** Every state that some order of the steps leads to, breadth first: the first broken promise comes with the shortest way to it. */
export function explore<S extends object>(
  start: S,
  steps: readonly Readonly<{ name: string; take(state: S): S }>[],
  broken: (state: S) => string,
  most = 100_000,
): Readonly<{ states: readonly S[]; broken: string | null; way: readonly string[] }> {
  const from = new Map<string, readonly [string, string] | null>([[JSON.stringify(start), null]])
  const states = [start]
  for (const state of states) {
    const key = JSON.stringify(state)
    for (const { name, take } of steps) {
      const next = take(state)
      if (next === state) continue
      const reached = JSON.stringify(next)
      if (from.has(reached)) continue
      from.set(reached, [key, name])
      states.push(next)
      if (states.length > most) throw new Error(`more than ${most} states`)
      const what = broken(next)
      if (what === '') continue
      const way: string[] = []
      for (let at = from.get(reached); at != null; at = from.get(at[0])) way.unshift(at[1])
      return { states, broken: what, way }
    }
  }
  return { states, broken: null, way: [] }
}
