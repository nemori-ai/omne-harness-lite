import { ConfigError } from '../config-schema.ts'
import type { PluginRow } from '../types.ts'

/** The official loop asks for four calls a step: take, model, act, batch_ready. */
const CALLS_PER_STEP = 4

export const HANDOFF = Object.freeze({ distortionThreshold: 0.05, steps: 2000 })

/** The run guard stands at twice the steps of a handoff: a session that may not hand off yet goes on past the line. */
export const MAX_LOOP_CALLS = 2 * HANDOFF.steps * CALLS_PER_STEP

const settingOf = (rows: readonly PluginRow[], id: string, path: readonly string[]): unknown =>
  path.reduce<unknown>(
    (at, name) => (typeof at === 'object' && at !== null ? Reflect.get(at, name) : undefined),
    rows.find(row => row.id === id)?.config,
  )

/** A guard at or below the handoff fails every long run before its work can go on in the next session. */
export function checkRunLength(rows: readonly PluginRow[]): void {
  const steps = settingOf(rows, 'context-compaction', ['handoff', 'steps'])
  const calls = settingOf(rows, 'agent-host', ['maxLoopCalls'])
  if (typeof steps !== 'number' || typeof calls !== 'number') return
  if (calls > steps * CALLS_PER_STEP) return
  throw new ConfigError(
    'invalid-config',
    `agent-host.maxLoopCalls (${calls}) must be more than ${CALLS_PER_STEP} times context-compaction.handoff.steps (${steps}): a run would fail before it could hand off`,
  )
}
