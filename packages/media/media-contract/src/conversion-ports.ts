import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import {
  declarationProblem,
  type ConverterEngine,
  type EngineEgress,
  type EngineParameters,
} from './engine.ts'
import type { Provenance } from './values.ts'

/** An engine for one conversion. `withdrawn` aborts when the engine leaves while it is lent. */
export type EngineLease = Readonly<{
  engine: ConverterEngine
  withdrawn: AbortSignal
  release(): void
}>

/** The engines registered now, read at every conversion as the tenant it is for. None of that name there, or two, is null. */
export interface Engines {
  borrow(name: string, tenant: TenantId): EngineLease | null
}

/** An engine while it is registered: `close` lends it no more, aborts its leases and settles when they are all back. */
export type HeldEngine = Readonly<{
  engine: ConverterEngine
  lend(): EngineLease | null
  close(): Promise<void>
}>

/** Holds an engine whose declaration holds; one that does not is refused with what does not. */
export function holdEngine(engine: ConverterEngine): HeldEngine {
  const problem = declarationProblem(engine.declaration)
  if (problem !== null) throw new TypeError(`a converter engine is refused: ${problem}`)
  const withdrawal = new AbortController()
  const gone = Promise.withResolvers<void>()
  let leases = 0
  const settle = (): void => {
    if (withdrawal.signal.aborted && leases === 0) gone.resolve()
  }
  return Object.freeze({
    engine,
    lend() {
      if (withdrawal.signal.aborted) return null
      leases += 1
      let back = false
      return {
        engine,
        withdrawn: withdrawal.signal,
        release() {
          if (back) return
          back = true
          leases -= 1
          settle()
        },
      }
    },
    close() {
      withdrawal.abort()
      settle()
      return gone.promise
    },
  })
}

export type DefinitionAnswer =
  | Readonly<{ kind: 'none' }>
  | Readonly<{
      kind: 'resolved'
      definition: Provenance
      engine: string
      parameters: EngineParameters
      egress: EngineEgress
    }>

/** Which converter definition is in force for a tenant and a kind of medium, now. */
export interface ConverterDefinitions {
  resolve(input: {
    tenant: TenantId
    mediaType: string
  }): Promise<Outcome<DefinitionAnswer, Readonly<{ kind: 'unavailable'; diagnostic: string }>>>
}

export interface MediaTimer {
  /** Calls `fire` once after the delay; the answer cancels it. */
  after(delayMs: number, fire: () => void): () => void
}
