import type { ServeInputs } from '../local/serve-command.ts'

export const EVAL_DROPPED_ROWS: readonly string[] = Object.freeze([
  'calendar',
  'schedule',
  'notification',
  'calendar-notification',
  'schedule-notification',
  'goal-notification',
  'dispatch-notification',
  'canvas-notification',
  'mcp-notification',
  'mcp-storage-sql',
  'mcp',
  'schedule-session',
  'notification-session',
  'canvas',
  'session-canvas',
  'media-canvas',
  'drb',
  'drb-session',
  'drb-resources',
  'drb-notification',
  'live',
  'mcp-access',
  'calendar-access',
  'schedule-access',
  'notification-access',
  'drb-access',
  'live-access',
  'canvas-access',
  'browser-access',
  'computer-access',
  'plugin-access',
  'plugin-host',
  'plugin-notification',
  'plugin-outbound',
  'plugin-server',
  'plugin-storage',
  'page-bundle-access',
])

/** The share of the window at which the eval assembly compacts; the release's own share stays as it is. */
export const EVAL_COMPACTION_TRIGGER_PERCENT = '80'

const PROFILES_ROW = 'model-profiles'
const SENDING_ROW = 'model-records'

type Fields = Readonly<Record<string, unknown>>

const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Fields)[name] : undefined

function keptRows(distribution: unknown): unknown {
  const rows = fieldOf(distribution, 'rows')
  if (!Array.isArray(rows)) return distribution
  return {
    ...(distribution as Fields),
    rows: rows.filter(row => !EVAL_DROPPED_ROWS.includes(fieldOf(row, 'id') as string)),
  }
}

/** An entry is left out when the row it names is: an insert after a left-out row takes its own row out with it. */
function keptOps(operator: unknown): unknown {
  const ops = fieldOf(operator, 'ops')
  if (!Array.isArray(ops)) return operator
  const gone = new Set<unknown>(EVAL_DROPPED_ROWS)
  const kept = ops.filter(op => {
    const inserted = fieldOf(fieldOf(op, 'row'), 'id')
    const target = fieldOf(op, fieldOf(op, 'kind') === 'insert' ? 'after' : 'id')
    if (!gone.has(target) && !gone.has(inserted)) return true
    if (inserted !== undefined) gone.add(inserted)
    return false
  })
  return { ...(operator as Fields), ops: kept }
}

/** Both rows carry the share and the release checks that they agree, so both are set. */
function triggered(operator: unknown): unknown {
  const ops = fieldOf(operator, 'ops')
  if (!Array.isArray(ops)) return operator
  const compactionTriggerPercent = EVAL_COMPACTION_TRIGGER_PERCENT
  const set = ops.map((op: unknown) => {
    const config = fieldOf(op, 'config') as Fields | undefined
    if (config === undefined) return op
    if (fieldOf(op, 'id') === PROFILES_ROW)
      return { ...(op as Fields), config: { ...config, compactionTriggerPercent } }
    const sendStage = fieldOf(config, 'sendStage') as Fields | undefined
    if (fieldOf(op, 'id') !== SENDING_ROW || sendStage === undefined) return op
    const profiles = { ...(fieldOf(sendStage, 'profiles') as Fields), compactionTriggerPercent }
    return { ...(op as Fields), config: { ...config, sendStage: { ...sendStage, profiles } } }
  })
  return { ...(operator as Fields), ops: set }
}

export function evalServeInputs(inputs: ServeInputs): ServeInputs {
  return {
    ...inputs,
    distribution: keptRows(inputs.distribution),
    ...(inputs.operator === undefined ? {} : { operator: triggered(keptOps(inputs.operator)) }),
  }
}
