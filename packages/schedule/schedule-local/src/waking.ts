import type { ScheduleCommands } from '@omne-harness/schedule-contract'

/** Every management command that may commit wakes the dispatcher once it ends, however it ends: an outcome not known may have landed, and a dispatcher at rest starts no round by itself. */
export function waking(commands: ScheduleCommands, wake: () => void): ScheduleCommands {
  const told = async <T>(answer: Promise<T>): Promise<T> => {
    try {
      return await answer
    } finally {
      wake()
    }
  }
  return {
    ...commands,
    create: (context, input) => told(commands.create(context, input)),
    execute: (context, input) => told(commands.execute(context, input)),
    subscribe: (context, input) => told(commands.subscribe(context, input)),
    changeSubscription: (context, input) => told(commands.changeSubscription(context, input)),
  }
}
