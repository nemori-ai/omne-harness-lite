import {
  calendarRunnerConfigurationSchema,
  type CalendarSupplyRunnerOptions,
} from './configuration.ts'
import { createCycle } from './cycle.ts'
import { drain } from './drain.ts'
import type {
  CalendarRunnerCycle,
  CalendarRunnerEvent,
  CalendarRunnerNext,
  CalendarRunnerStop,
} from './events.ts'

export type { CalendarRunnerConfiguration, CalendarSupplyRunnerOptions } from './configuration.ts'
export type {
  CalendarRunnerCycle,
  CalendarRunnerEvent,
  CalendarRunnerNext,
  CalendarRunnerPhase,
  CalendarRunnerStop,
} from './events.ts'

export function createCalendarSupplyRunner(options: CalendarSupplyRunnerOptions) {
  const { supply, ...configuration } = options
  const config = calendarRunnerConfigurationSchema.parse(configuration)
  let state: 'idle' | 'running' | 'stopped' = 'idle'
  let cancelNext = (): void => {}
  let again = false
  let pending: Promise<CalendarRunnerCycle> | undefined
  let stopping: Promise<CalendarRunnerStop> | undefined
  let observerFailure: string | null = null

  async function observe(event: CalendarRunnerEvent) {
    try {
      await config.observer.observe(event)
    } catch (error) {
      observerFailure = `${config.observer.name}: ${String(error)}`
    }
  }

  const cycle = createCycle(
    { supply, config, running: () => state === 'running' },
    observe,
    () => observerFailure,
  )

  function wait(next: CalendarRunnerNext): void {
    if (state !== 'running') return
    if (again) {
      again = false
      void tick()
    } else if (next === 'retry') cancelNext = config.timers.after(config.retryMs, () => void tick())
    else if (next !== 'rest') cancelNext = config.timers.at(Date.parse(next.at), () => void tick())
  }

  function tick(): Promise<CalendarRunnerCycle> {
    if (state !== 'running')
      return Promise.resolve({ kind: 'stopped', events: [], observerFailure, next: 'rest' })
    if (pending) {
      again = true
      return pending
    }
    cancelNext()
    cancelNext = () => {}
    pending = Promise.resolve()
      .then(cycle)
      .then(done => {
        pending = undefined
        wait(done.next)
        return done
      })
    return pending
  }

  function stop(): Promise<CalendarRunnerStop> {
    if (stopping) return stopping
    state = 'stopped'
    cancelNext()
    let supplyStop: CalendarRunnerStop['supplyStop']
    try {
      supplyStop = { kind: 'returned', value: supply.stop() }
    } catch (error) {
      supplyStop = { kind: 'failed', message: String(error) }
    }
    stopping = (async () => {
      const inFlight = await drain(pending ?? Promise.resolve(), config.drainTimeoutMs)
      const report: CalendarRunnerStop = {
        kind: 'stopped',
        timer: 'cleared',
        inFlight,
        durableRuns: 'retained',
        supplyStop,
        observerFailure,
      }
      const notification = observe(report)
      const notificationState = await drain(notification, config.drainTimeoutMs)
      if (notificationState === 'retained')
        observerFailure = `${config.observer.name}: stop observation retained`
      return { ...report, observerFailure }
    })()
    return stopping
  }

  return {
    start() {
      if (state === 'idle') state = 'running'
      return tick()
    },
    tick,
    stop,
    inspect: () => ({
      state,
      inFlight: pending ? ('pending' as const) : ('settled' as const),
      observerFailure,
    }),
  }
}

export type CalendarSupplyRunner = ReturnType<typeof createCalendarSupplyRunner>
