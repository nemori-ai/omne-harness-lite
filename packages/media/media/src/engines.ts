import {
  holdEngine,
  type ConverterEngine,
  type Engines,
  type HeldEngine,
} from '@omne-harness/media-contract'

export type EngineRegistration = Readonly<{
  /** Stops the lending of the engine and tells its leases; settles when they are all back. */
  release(): Promise<void>
}>
export type EngineRegistry = Engines &
  Readonly<{ contribute(engine: ConverterEngine): EngineRegistration }>

/** The engines held in memory, for a use without the registry: every tenant sees them all, and a name with two lends none. */
export function createEngineRegistry(): EngineRegistry {
  let held: readonly HeldEngine[] = []
  return {
    contribute(engine) {
      const mine = holdEngine(engine)
      held = [...held, mine]
      return {
        release() {
          held = held.filter(each => each !== mine)
          return mine.close()
        },
      }
    },
    borrow(name) {
      const named = held.filter(each => each.engine.declaration.name === name)
      return named.length === 1 ? named[0]!.lend() : null
    },
  }
}
