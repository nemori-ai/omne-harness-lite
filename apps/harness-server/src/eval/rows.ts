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
  'plugin-access',
  'plugin-host',
  'plugin-notification',
  'plugin-outbound',
  'plugin-server',
  'plugin-storage',
  'page-bundle-access',
])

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

export function evalServeInputs(inputs: ServeInputs): ServeInputs {
  return {
    ...inputs,
    distribution: keptRows(inputs.distribution),
    ...(inputs.operator === undefined ? {} : { operator: keptOps(inputs.operator) }),
  }
}
