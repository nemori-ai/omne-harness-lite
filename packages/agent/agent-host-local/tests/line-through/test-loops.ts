import { graphLoops, HEARD_POINT } from '@omne-harness/agent-contract/testing'
import type { LoopData, LoopPointDeclaration } from '@omne-harness/agent-contract'

export type TestLoop = LoopData
type Points = Readonly<Record<string, readonly LoopPointDeclaration[]>>

/** The loop ports of a world whose loops are these graphs, by name; each may hand what it heard to the point `heard`. The definition also references what each graph `handed` in with a session asks for. */
export function loopsOf(
  loops: Readonly<Record<string, TestLoop>>,
  points: Points = {},
  handed: Readonly<Record<string, TestLoop>> = {},
) {
  const heard = Object.fromEntries(
    Object.keys(loops).map(name => [name, [...(points[name] ?? []), HEARD_POINT]]),
  )
  return graphLoops<unknown>(loops, heard, handed)
}

/** The loops of a world where no session chose one: each runs the official loop, which Agent answers itself. */
export const defaultLoops = () => loopsOf({})
