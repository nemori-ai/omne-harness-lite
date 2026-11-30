import type { TenantId } from '@omne-harness/drb-contract'
import type { DrbStore, StoreAnswer } from '@omne-harness/drb'

export type DrbChangeListener = (tenant: TenantId) => void
export type DrbChanges = Readonly<{
  subscribe(listener: DrbChangeListener): () => void
  emit(tenant: TenantId): void
  /** Ends every subscription: nobody is told anything afterwards. */
  close(): void
}>

export function createChanges(report: (error: unknown) => void): DrbChanges {
  const listeners = new Set<DrbChangeListener>()
  let closed = false
  return {
    subscribe(listener) {
      if (!closed) listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    emit(tenant) {
      for (const listener of listeners) {
        try {
          listener(tenant)
        } catch (error) {
          report(error)
        }
      }
    },
    close() {
      closed = true
      listeners.clear()
    },
  }
}

const WRITES = [
  'create',
  'adjust',
  'sleep',
  'operation',
  'note',
  'close',
  'pending',
  'dropOutbox',
] as const satisfies readonly (keyof DrbStore)[]

/** Tells the listeners after every commit that may have changed the DRBs of a tenant: one that committed, or whose end is not known. */
export function observed(store: DrbStore, changes: DrbChanges): DrbStore {
  const wrapped: Partial<Record<(typeof WRITES)[number], unknown>> = {}
  for (const name of WRITES) {
    const write = store[name] as (tenant: TenantId, command: never) => Promise<StoreAnswer<unknown>>
    wrapped[name] = async (tenant: TenantId, command: never) => {
      const answer = await write(tenant, command)
      if (answer.kind !== 'rolled-back') changes.emit(tenant)
      return answer
    }
  }
  return { ...store, ...wrapped } as DrbStore
}
