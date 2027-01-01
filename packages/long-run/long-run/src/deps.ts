import type {
  LongRunHolding,
  HandoffLift,
  LineCalls,
  LineHistory,
  LineSessions,
  LongRunAuthority,
  LongRunChanges,
  LongRunHints,
  LongRunNotices,
} from './ports.ts'
import type { LongRunStore } from './store.ts'

export type LongRunLimits = Readonly<{
  /** How often in a row the agent is sent on while no less is left. */
  sendsOn: number
}>
export type Deps = Readonly<{
  store: LongRunStore
  authority: LongRunAuthority
  sessions: LineSessions
  history: LineHistory
  calls: LineCalls
  handoffs: HandoffLift
  notices: LongRunNotices
  changes?: LongRunChanges | undefined
  /** Absent: what is written down is not held against what was said. */
  holding?: LongRunHolding | undefined
  hints: LongRunHints
  clock: Readonly<{ now(): string }>
  /** The place before everything a line has in its history. */
  beginning(session: string): string
  limits: LongRunLimits
}>
