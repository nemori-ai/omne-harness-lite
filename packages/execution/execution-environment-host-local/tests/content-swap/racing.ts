/** `wrote` nothing when it removes, `over` nothing where there was none. */
export type Raced = Readonly<{
  kind: 'trying' | 'done' | 'refused'
  wrote: string | null
  over: string | null
}>

/** What was done and is neither there, nor set aside, nor known to who wrote over it. Who was killed may have
 *  written over what it read: it did when what it was about to write is anywhere, and it may have when it removed. */
export function lostInRace(told: readonly Raced[], there: ReadonlySet<string>): readonly string[] {
  const tried = told.filter(
    ({ kind }, at) => kind !== 'refused' && told[at + 1]?.kind !== 'refused',
  )
  const written = told.flatMap(({ kind, wrote }) =>
    kind === 'done' && wrote !== null ? [wrote] : [],
  )
  const known = new Set([...there, ...written])
  const over = new Set<string>()
  for (let size = -1; size !== over.size;) {
    size = over.size
    for (const each of tried) {
      const isMade =
        each.kind === 'done' || each.wrote === null || known.has(each.wrote) || over.has(each.wrote)
      if (isMade && each.over !== null) over.add(each.over)
    }
  }
  return written.filter(content => !there.has(content) && !over.has(content))
}
