import type { CalendarSupplyApplication } from '@omne-harness/calendar'
import type { CalendarCallContext } from '@omne-harness/calendar-contract'
import type { CalendarRunnerConfiguration } from './configuration.ts'
import type {
  CalendarRunnerCycle,
  CalendarRunnerEvent,
  CalendarRunnerNext,
  CalendarRunnerPhase,
} from './events.ts'

type Report = (event: CalendarRunnerEvent) => Promise<void>
type Parts = Readonly<{
  supply: CalendarSupplyApplication
  config: CalendarRunnerConfiguration
  running: () => boolean
}>
type Progress = { seeded: boolean; initialized: boolean }

const elsewhere = async (owns: (() => Promise<boolean>) | undefined): Promise<boolean> =>
  owns !== undefined && !(await owns())

async function initialize(
  parts: Parts,
  progress: Progress,
  context: CalendarCallContext,
  report: Report,
) {
  const { supply, config } = parts
  let phase: CalendarRunnerPhase = 'importSeed'
  try {
    if (!progress.seeded) {
      if (config.seed === null) await report({ kind: 'seedSkipped', reason: 'notConfigured' })
      else {
        const result = await supply.importSeed(context, config.seed)
        await report({ kind: 'result', phase: 'importSeed', result })
        if (
          result.kind !== 'ok' ||
          result.value.results.some(
            item =>
              item.outcome.kind !== 'recorded' ||
              !['published', 'noChange'].includes(item.outcome.receipt.disposition),
          )
        )
          return
      }
      progress.seeded = true
    }
    if (!parts.running()) return
    phase = 'initialize'
    const result = await supply.initialize(context, {
      operationKey: config.initializationOperationKey,
    })
    await report({ kind: 'result', phase: 'initialize', result })
    progress.initialized =
      result.kind === 'ok' && result.value.every(source => source.result.kind === 'ok')
  } catch (error) {
    await report({ kind: 'failure', phase, message: String(error) })
  }
}

async function runPhases(
  parts: Parts,
  context: CalendarCallContext,
  report: Report,
): Promise<boolean> {
  const { supply, config } = parts
  for (const phase of ['recover', 'runDue', 'deliverReactions'] as const) {
    if (!parts.running()) return false
    if (!config.phases[phase]) continue
    try {
      if (phase === 'deliverReactions')
        await report({
          kind: 'result',
          phase,
          result: await supply.deliverReactions(context, {
            limit: config.limit,
            acknowledgementKey: config.acknowledgementKey,
          }),
        })
      else if (phase === 'recover')
        await report({
          kind: 'result',
          phase,
          result: await supply.recover(context, { limit: config.limit }),
        })
      else
        await report({
          kind: 'result',
          phase,
          result: await supply.runDue(context, { limit: config.limit }),
        })
    } catch (error) {
      await report({ kind: 'failure', phase, message: String(error) })
      return false
    }
  }
  return true
}

async function left(
  parts: Parts,
  context: CalendarCallContext,
  report: Report,
): Promise<CalendarRunnerNext> {
  const { supply, config } = parts
  let result
  try {
    result = await supply.outstanding(context)
  } catch (error) {
    await report({ kind: 'failure', phase: 'outstanding', message: String(error) })
    return 'retry'
  }
  await report({ kind: 'result', phase: 'outstanding', result })
  if (result.kind !== 'ok') return 'retry'
  const { recover, runDue, deliverReactions } = config.phases
  const { runs, due, reactions, nextDue } = result.value
  if ((recover && runs) || (runDue && due) || (deliverReactions && reactions)) return 'retry'
  return runDue && nextDue !== null ? { at: nextDue } : 'rest'
}

/** One cycle of the runner: whose the supply is, the seed and the plans once, the phases, and what is left to wait for. */
export function createCycle(
  parts: Parts,
  observe: Report,
  observerFailure: () => string | null,
): () => Promise<CalendarRunnerCycle> {
  const { config } = parts
  const progress: Progress = { seeded: false, initialized: false }
  const stopped = (events: CalendarRunnerEvent[]): CalendarRunnerCycle => ({
    kind: 'stopped',
    events,
    observerFailure: observerFailure(),
    next: 'rest',
  })
  return async () => {
    const events: CalendarRunnerEvent[] = []
    const report = async (event: CalendarRunnerEvent) => {
      events.push(event)
      await observe(event)
    }
    let next: CalendarRunnerNext = 'retry'
    try {
      if (!parts.running()) return stopped(events)
      if (await elsewhere(config.owns))
        return { kind: 'settled', events, observerFailure: observerFailure(), next }
      const context = await config.contextSupplier()
      if (!parts.running()) return stopped(events)
      if (!progress.initialized) await initialize(parts, progress, context, report)
      if (progress.initialized && (await runPhases(parts, context, report)))
        next = await left(parts, context, report)
    } catch (error) {
      await report({ kind: 'failure', phase: 'context', message: String(error) })
    }
    return parts.running()
      ? { kind: 'settled', events, observerFailure: observerFailure(), next }
      : stopped(events)
  }
}
