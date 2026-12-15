import type { Context } from '@deepseek-ai/cordis'
import type { SessionWorkPrincipals } from '@omne-harness/session-contract'
import type { UnitPeers } from '@omne-harness/sqlite-provider'
import type { SlotReads } from '../locality/index.ts'
import type { ModelHostPort, ModelReadersPort, ModelRecordsPort } from './composition.ts'

export type ModelRowPorts = Readonly<{
  records: ModelRecordsPort
  host: ModelHostPort
  readers: ModelReadersPort
  /** Issues the work principal of a session in this process; what a call or result from another process acts under here. */
  sessionWork(): SessionWorkPrincipals<unknown> | undefined
}>

const registered = new WeakMap<Context, ModelRowPorts>()

export function registerModelRowPorts(scope: Context, ports: ModelRowPorts): void {
  const { root } = scope
  const existing = registered.get(root)
  if (existing !== undefined && existing !== ports)
    throw new Error('model row ports: this run already registered different ports')
  registered.set(root, ports)
}

export function modelRecordsPortOf(ctx: Context): ModelRecordsPort | undefined {
  return registered.get(ctx.root)?.records
}

export function modelHostPortOf(ctx: Context): ModelHostPort | undefined {
  return registered.get(ctx.root)?.host
}

export function modelReadersPortOf(ctx: Context): ModelReadersPort | undefined {
  return registered.get(ctx.root)?.readers
}

export function modelSessionWorkOf(ctx: Context): SessionWorkPrincipals<unknown> | undefined {
  return registered.get(ctx.root)?.sessionWork()
}

/** What the row that sees the storage lays for the crossing of the model runtime: the unit port, and the session of an execution. */
export type ModelCrossingGround = Readonly<{
  peers: UnitPeers | undefined
  sessionOfExecution(tenant: string, execution: string): Promise<string | null | undefined>
}>

const grounds = new WeakMap<Context, ModelCrossingGround>()

export function layModelCrossingGround(ctx: Context, ground: ModelCrossingGround): () => void {
  grounds.set(ctx.root, ground)
  return () => void (grounds.get(ctx.root) === ground && grounds.delete(ctx.root))
}

export function modelCrossingGroundOf(ctx: Context): ModelCrossingGround | undefined {
  return grounds.get(ctx.root)
}

const slotReads = new WeakMap<Context, () => SlotReads<string> | undefined>()

/** How this run asks the other slots for the Model records they keep; laid by the row that keeps them here. */
export function layModelSlotReads(
  ctx: Context,
  reads: () => SlotReads<string> | undefined,
): () => void {
  slotReads.set(ctx.root, reads)
  return () => void (slotReads.get(ctx.root) === reads && slotReads.delete(ctx.root))
}

export function modelSlotReadsOf(ctx: Context): SlotReads<string> | undefined {
  return slotReads.get(ctx.root)?.()
}
