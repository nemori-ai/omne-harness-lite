import { directoryHolds, pathSegments, type RelativePath } from '@omne-harness/workspace-contract'

/** Where a search goes in, each place a way in to what the ones before it do not come to, and the directories it leaves out. */
export type Searched = Readonly<{
  starts: readonly RelativePath[]
  without: readonly RelativePath[]
}>

const depthOf = (path: RelativePath): number => pathSegments(path).length
export const outermost = (paths: readonly RelativePath[]): readonly RelativePath[] =>
  [...new Set(paths)].filter(
    path => !paths.some(other => other !== path && directoryHolds(other, path)),
  )
const deepestOver = (all: readonly RelativePath[], path: RelativePath): number =>
  Math.max(-1, ...all.filter(each => directoryHolds(each, path)).map(depthOf))

/** From a start all is come to that no directory left out stands before: what lies open behind one is a start of its own. */
export function startsIn(
  path: RelativePath,
  ways: readonly RelativePath[],
  without: readonly RelativePath[],
): readonly RelativePath[] {
  const starts = [path]
  const below = [...new Set(ways)].filter(way => way !== path && directoryHolds(path, way))
  for (const way of below.sort(
    (one, other) => depthOf(one) - depthOf(other) || (one < other ? -1 : 1),
  ))
    if (deepestOver(without, way) > deepestOver(starts, way)) starts.push(way)
  return starts
}
