import { z } from 'zod'
import { calendarProbeInputSchema } from '@omne-harness/calendar-contract'
import type { ReadHandlerModule, ReadPort } from '@omne-harness/sql-contract/worker'
import type { JsonValue } from '@omne-harness/sql-contract'
import {
  HANDLER,
  PROTOCOL,
  PAGE_LIMIT,
  readSchema,
  runSchema,
  storedRunSchema,
  storedSchema,
  storedStandingSchema,
  type Read,
} from './schema.ts'
import { count, record, records } from './records.ts'

type LastFailed = Readonly<{ lastFailed?: { came: string[]; reasons: string[] } }>

/** What a failed refresh had in hand, and what was said of it. */
function lastFailedOf(port: ReadPort, sequence: unknown): LastFailed {
  if (sequence === null) return {}
  const run = record(
    port,
    'SELECT record FROM ca_supply_runs WHERE sequence = ?',
    [Number(sequence)],
    storedRunSchema,
  )
  if (run?.command.address.operation !== 'refresh') return {}
  const { sources, reasons } = run.command.candidate
  return { lastFailed: { came: sources.map(source => source.sourceId), reasons: [...reasons] } }
}

function health(input: Extract<Read, { kind: 'health' }>, port: ReadPort): JsonValue {
  const params = [input.systemScopeRef, input.calendarId]
  const pendingRuns = records(
    port,
    'SELECT record FROM ca_supply_runs WHERE scope = ? AND calendar = ? AND completion IS NULL ORDER BY sequence LIMIT ?',
    [...params, PAGE_LIMIT + 1],
    runSchema,
  )
  const sources = records(
    port,
    'SELECT standing FROM ca_supply_sources WHERE scope = ? AND calendar = ? ORDER BY source LIMIT ?',
    [...params, PAGE_LIMIT + 1],
    storedStandingSchema,
  )
  if (pendingRuns.length > PAGE_LIMIT || sources.length > PAGE_LIMIT)
    return { kind: 'capacity', reason: 'healthCapacityExceeded' }
  const success = port.execute(
    "SELECT sequence, completed_at FROM ca_supply_runs WHERE scope = ? AND calendar = ? AND outcome IN ('published','noChange') ORDER BY sequence DESC LIMIT 1",
    params,
  ).rows[0]
  const failures = port.execute(
    "SELECT count(*), min(completed_at), max(sequence) FROM ca_supply_runs WHERE scope = ? AND calendar = ? AND sequence > ? AND outcome IN ('withheld','rejected','refused') LIMIT 1",
    [...params, success?.[0] ?? 0],
  ).rows[0]
  return {
    pendingRuns,
    sources,
    consecutiveFailures: count(failures?.[0]),
    failingSince: z
      .string()
      .nullable()
      .parse(failures?.[1] ?? null),
    ...lastFailedOf(port, failures?.[2] ?? null),
    lastSuccess: success === undefined ? null : z.string().parse(success[1]),
  }
}
function read(input: Read, port: ReadPort): JsonValue {
  switch (input.kind) {
    case 'health':
      return health(input, port)
    case 'material':
      return z
        .json()
        .parse(
          record(
            port,
            'SELECT record FROM ca_supply_materials WHERE scope = ? AND reference = ?',
            [input.systemScopeRef, input.reference],
            storedSchema,
          ),
        )
    case 'run': {
      const row = port.execute(
        'SELECT record, completion FROM ca_supply_runs WHERE scope = ? AND operation_ref = ? LIMIT 1',
        [input.systemScopeRef, input.operationRef],
      ).rows[0]
      return row === undefined
        ? null
        : {
            state: row[1] === null ? 'pending' : 'completed',
            run: z.json().parse(JSON.parse(z.string().parse(row[0]))),
          }
    }
    case 'pending':
      return records(
        port,
        'SELECT record FROM ca_supply_runs WHERE scope = ? AND completion IS NULL ORDER BY sequence LIMIT ?',
        [input.systemScopeRef, input.limit],
        runSchema,
      )
    case 'outstanding':
      return {
        pendingRuns:
          port.execute(
            'SELECT 1 FROM ca_supply_runs WHERE scope = ? AND completion IS NULL LIMIT 1',
            [input.systemScopeRef],
          ).rows.length > 0,
        nextDue: z
          .string()
          .nullable()
          .parse(
            port.execute(
              'SELECT next_due FROM ca_supply_sources WHERE scope = ? ORDER BY next_due LIMIT 1',
              [input.systemScopeRef],
            ).rows[0]?.[0] ?? null,
          ),
      }
    case 'due':
      return records(
        port,
        'SELECT due_input FROM ca_supply_sources WHERE scope = ? AND next_due <= ? ORDER BY next_due, calendar, source LIMIT ?',
        [input.systemScopeRef, input.at, input.limit],
        calendarProbeInputSchema,
      )
  }
}
export default {
  handler: HANDLER,
  protocol: PROTOCOL,
  read(input, port) {
    return { kind: 'read', output: read(readSchema.parse(input), port) }
  },
} satisfies ReadHandlerModule
