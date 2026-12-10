import type { TenantId } from '@omne-harness/drb-contract'
import type { DrbStore, StoreAnswer } from '@omne-harness/drb'
import {
  DRB_WRITES,
  type DrbChangeListener,
  type DrbWrite,
} from '@omne-harness/drb-cordis-contract/cordis'

export type { DrbChangeListener }
export type DrbChanges = Readonly<{
  subscribe(listener: DrbChangeListener): () => void
  emit(tenant: TenantId, write: DrbWrite): void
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
    emit(tenant, write) {
      for (const listener of listeners) {
        try {
          listener(tenant, write)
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

const WRITES = DRB_WRITES satisfies readonly (keyof DrbStore)[]

/** Tells the listeners after every commit that may have changed the DRBs of a tenant: one that committed, or whose end is not known. */
export function observed(store: DrbStore, changes: DrbChanges): DrbStore {
  const wrapped: Partial<Record<(typeof WRITES)[number], unknown>> = {}
  for (const name of WRITES) {
    const write = store[name] as (tenant: TenantId, command: never) => Promise<StoreAnswer<unknown>>
    wrapped[name] = async (tenant: TenantId, command: never) => {
      const answer = await write(tenant, command)
      if (answer.kind !== 'rolled-back') changes.emit(tenant, name)
      return answer
    }
  }
  return { ...store, ...wrapped } as DrbStore
}
