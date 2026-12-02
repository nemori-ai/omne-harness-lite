import { OFFICIAL_LOOP } from '@omne-harness/agent'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'

/** The official loop is decided by its graph: a world that still ran its source through the program facility fails. */
export function officialScript(): LoopScript {
  return () => Promise.reject(new Error('the official loop ran as a script'))
}

/** The loops of a world where no session chose one: each runs the official loop by its source. */
export const defaultLoops = () =>
  scriptedLoops<unknown>({ [OFFICIAL_LOOP.definition.source]: officialScript() })
