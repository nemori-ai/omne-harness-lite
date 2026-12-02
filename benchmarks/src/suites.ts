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
import { OBJECTS } from './objects/index.ts'
import { continuationOf } from './suites/continuation.ts'
import { LONG_SESSION } from './suites/long.ts'
import { SWARM } from './suites/swarm.ts'
import { TWO_TENANTS } from './suites/tenants.ts'

export const SUITES: readonly Suite[] = [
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
  ...OBJECTS.map(continuationOf),
]
