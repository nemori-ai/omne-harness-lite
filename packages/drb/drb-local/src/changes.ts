import type { DrbId, TenantId } from '@omne-harness/drb-contract'
import type { AttachCommand, DrbStore, StoreAnswer } from '@omne-harness/drb'
import {
  DRB_WRITES,
  type DrbChangeListener,
  type DrbWrite,
} from '@omne-harness/drb-cordis-contract/cordis'

export type { DrbChangeListener }
export type DrbChanges = Readonly<{
  subscribe(listener: DrbChangeListener): () => void
  emit(tenant: TenantId, write: DrbWrite, drb?: DrbId): void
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
    emit(tenant, write, drb) {
      for (const listener of listeners) {
        try {
          listener(tenant, write, drb)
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

/** The DRB whose members a write changes; none when it changes no members. */
function membersOf(name: DrbWrite, command: unknown): DrbId | undefined {
  if (name === 'adjust' || name === 'close') return (command as Readonly<{ id: DrbId }>).id
  if (name !== 'attach') return undefined
  const { put } = command as AttachCommand
  return put.kind === 'adjust' ? put.id : undefined
}

/** Tells the listeners after every commit that may have changed the DRBs of a tenant: one that committed, or whose end is not known. */
export function observed(store: DrbStore, changes: DrbChanges): DrbStore {
  const wrapped: Partial<Record<(typeof WRITES)[number], unknown>> = {}
  for (const name of WRITES) {
    const write = store[name] as (tenant: TenantId, command: never) => Promise<StoreAnswer<unknown>>
    wrapped[name] = async (tenant: TenantId, command: never) => {
      const answer = await write(tenant, command)
      if (answer.kind !== 'rolled-back') changes.emit(tenant, name, membersOf(name, command))
      return answer
    }
  }
  return { ...store, ...wrapped } as DrbStore
}
