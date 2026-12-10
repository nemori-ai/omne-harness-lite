import type { Suite } from '@omne-harness/perf-harness'
import {
  ATTACHMENTS,
  BACKGROUND_CALLS,
  CATCH_UP,
  COLD_OPEN,
  COMPACTION,
  MULTI_ROUND,
  MULTI_STEP,
  TOOL_RESULT,
} from './suites/sessions.ts'
import { labAssembly, type LabAssembly } from './driver/lab.ts'
import { CACHE } from './suites/cache.ts'
import { LONG_SESSION } from './suites/long.ts'
import { SWARM } from './suites/swarm.ts'
import { TWO_TENANTS } from './suites/tenants.ts'

const ALL: readonly Suite[] = [
  MULTI_STEP,
  MULTI_ROUND,
  COLD_OPEN,
  CATCH_UP,
  COMPACTION,
  TOOL_RESULT,
  BACKGROUND_CALLS,
  ATTACHMENTS,
  TWO_TENANTS,
  SWARM,
  LONG_SESSION,
  CACHE,
]

/** The suites as they run under one assembly of the lab: what was asked enters the plan, so the
 *  assembly identity of a run under the daemon differs from that of a run under one process. */
export function suitesUnder(asked: LabAssembly | undefined): readonly Suite[] {
  if (asked === undefined) return ALL
  return ALL.map(suite => ({
    ...suite,
    plan: name => {
      const planned = suite.plan(name)
      return { ...planned, assembly: { ...(planned.assembly as object), process: asked } }
    },
  }))
}

export const SUITES: readonly Suite[] = suitesUnder(labAssembly())
