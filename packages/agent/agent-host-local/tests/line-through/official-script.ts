import { OFFICIAL_LOOP } from '@omne-harness/agent'
import type { LoopData } from '@omne-harness/agent-contract'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'

const ENTRIES = ['take', 'model', 'act', 'tool', 'compact', 'extend', 'finish', 'fail'] as const
type Call = (argument?: LoopData) => Promise<LoopData>
type Body = (...calls: Call[]) => Promise<LoopData | null>
const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (
  ...parameters: string[]
) => Body

/** The official loop's own source, each call a global of the script as the program facility gives it. */
export function officialScript(): LoopScript {
  const body = new AsyncFunction(...ENTRIES, OFFICIAL_LOOP.definition.source)
  return call =>
    body(
      ...ENTRIES.map(
        entry => (argument?: LoopData) =>
          argument === undefined ? call(entry) : call(entry, argument),
      ),
    )
}

/** The loops of a world where no session chose one: each runs the official loop by its source. */
export const defaultLoops = () =>
  scriptedLoops<unknown>({ [OFFICIAL_LOOP.definition.source]: officialScript() })
