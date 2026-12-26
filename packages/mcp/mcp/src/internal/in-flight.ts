import type { TenantId } from '@omne-harness/legal-identity'
import type { CancelAnswer, CorrelationKey, Generation } from '@omne-harness/mcp-contract'
import type { ConnectionView } from './entry.ts'
import { tenantTextOf } from './text.ts'

export type InFlightKey = Readonly<{
  tenant: TenantId
  principalKey: string
  correlationKey: CorrelationKey
}>

export type Reservation = Readonly<{
  stop: AbortSignal
  recordSent(connection: ConnectionView, generation: Generation): void
  conclude(): void
}>

type Stopping = Readonly<{ stop: AbortSignal; cancel: AbortController }>

type Place =
  | (Readonly<{ phase: 'reserved' }> & Stopping)
  | (Readonly<{ phase: 'sent'; generation: Generation; connection: ConnectionView }> & Stopping)
  | Readonly<{ phase: 'ended' }>

type Cell = { place: Place }

/** A call that ended is told from one that never was until this many others ended after it. */
export const ENDED_KEPT = 1024

const ENDED: Place = { phase: 'ended' }

function textOf(key: InFlightKey): string {
  return JSON.stringify([tenantTextOf(key.tenant), key.principalKey, key.correlationKey])
}

export class InFlightCalls {
  readonly #cells = new Map<string, Cell>()
  readonly #ended = new Set<string>()

  #end(text: string): void {
    this.#ended.add(text)
    if (this.#ended.size > ENDED_KEPT) this.#ended.delete(this.#ended.values().next().value!)
  }

  reserve(key: InFlightKey, signal: AbortSignal): Reservation | 'in-use' {
    const text = textOf(key)
    if (this.#cells.has(text)) return 'in-use'
    this.#ended.delete(text)
    const cancel = new AbortController()
    const stop = AbortSignal.any([signal, cancel.signal])
    const cell: Cell = { place: { phase: 'reserved', stop, cancel } }
    this.#cells.set(text, cell)
    return {
      stop,
      recordSent: (connection, generation) => {
        if (cell.place.phase !== 'reserved') return
        cell.place = { phase: 'sent', generation, connection, stop, cancel }
      },
      conclude: () => {
        const { phase } = cell.place
        if (phase === 'ended') return
        cell.place = ENDED
        this.#cells.delete(text)
        if (phase === 'sent' || stop.aborted) this.#end(text)
      },
    }
  }

  cancel(key: InFlightKey): CancelAnswer {
    const text = textOf(key)
    const place = this.#cells.get(text)?.place
    if (place === undefined) return this.#ended.has(text) ? 'no-call-in-flight' : 'unknown'
    switch (place.phase) {
      case 'ended':
        return 'no-call-in-flight'
      case 'reserved':
        place.cancel.abort()
        return 'signalled'
      case 'sent':
        if (!place.connection.isCurrent(place.generation)) return 'unknown'
        place.cancel.abort()
        return 'signalled'
      default: {
        const exhaustive: never = place
        return exhaustive
      }
    }
  }
}
