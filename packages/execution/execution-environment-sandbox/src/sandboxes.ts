import type { ConnectionRecord, EgressDoor, EgressProxy } from '@omne-harness/egress-proxy'
import type {
  ManagedResource,
  ProviderAcquireInput,
  ResourceLedger,
} from '@omne-harness/execution-environment-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SandboxBackend } from './backend.ts'
import { createSlots } from './slots.ts'

export type RecordedFor = Pick<ProviderAcquireInput, 'tenant' | 'acquisition' | 'origin' | 'scope'>
/** Settled once the line is kept; the connection waits for it. */
export type KeepRecord = (line: ConnectionRecord, of: RecordedFor) => Promise<void>

/** One place to run in: a temporary directory and a way out, its own until nothing runs in it any more. */
export type Sandbox = Readonly<{
  slot: number
  temporary: string
  /** Undefined: there is no way out, and nothing in it connects anywhere. */
  door: EgressDoor | undefined
  /** Answers what lets go of it: settled once it is over, if this was the last. */
  hold(): () => Promise<void>
  heldBy(call: ProviderAcquireInput): Promise<void>
  /** Nobody answers for it, unless another call took it up meanwhile. */
  leftBy(call: ProviderAcquireInput): Promise<void>
  ended: Promise<void>
  neighbours(): readonly number[]
}>

type Ports = Readonly<{
  capacity: number
  backend: SandboxBackend
  proxy: EgressProxy
  record: KeepRecord
}>
const isLocal = (host: string) => host === 'localhost'
const askerOf = ({ acquisition, reach }: ProviderAcquireInput) => ({
  id: acquisition,
  ask: reach ?? (() => Promise.resolve({ kind: 'unavailable' } as const)),
})

const lineOf = ({ tenant, retention }: ProviderAcquireInput) => {
  const encoded = tenantCodec.encode(tenant)
  return retention === undefined || !encoded.ok
    ? ''
    : JSON.stringify([encoded.value, retention.scope.ref])
}

export function createSandboxes({ capacity, backend, proxy, record }: Ports) {
  const slots = createSlots(capacity)
  const live = new Map<number, string>()
  return Object.freeze({
    /** Undefined: there are as many as there may be. The first hold is the caller's. */
    async take(
      first: ProviderAcquireInput,
    ): Promise<(Sandbox & { letGo(): Promise<void> }) | undefined> {
      const slot = slots.take()
      if (slot === undefined) return undefined
      const giveBack = slot.hold()
      let holder = first
      let isLeft = false
      let holds = 0
      const over = Promise.withResolvers<void>()
      let door: EgressDoor | undefined
      const end = async () => {
        await door?.close()
        await backend.clear(slot.index).catch(() => undefined)
        live.delete(slot.index)
        giveBack()
        over.resolve()
      }
      const hold = () => {
        holds += 1
        let isHeld = true
        return async () => {
          if (!isHeld) return
          isHeld = false
          holds -= 1
          if (holds === 0) await end()
        }
      }
      const letGo = hold()
      const line = lineOf(first)
      live.set(slot.index, line)
      try {
        ;[door] = await Promise.all([
          proxy.open({
            holder: askerOf(first),
            opened: (first.opened ?? []).filter(({ destination }) => !isLocal(destination.host)),
            write: line => record(line, holder),
          }),
          backend.clear(slot.index),
        ])
      } catch (error) {
        await letGo()
        throw error
      }
      return Object.freeze({
        slot: slot.index,
        temporary: backend.temporaryOf(slot.index),
        door,
        hold,
        letGo,
        ended: over.promise,
        neighbours: () =>
          [...live].flatMap(([index, other]) =>
            index !== slot.index && other !== '' && other === line ? [index] : [],
          ),
        async heldBy(call: ProviderAcquireInput) {
          if (call === holder && !isLeft) return
          holder = call
          isLeft = false
          await door?.heldBy(askerOf(call))
        },
        async leftBy(call: ProviderAcquireInput) {
          if (call !== holder) return
          isLeft = true
          await door?.heldBy(null)
        },
      })
    },
  })
}

/** A sandbox is held by whatever a ledger has down as running in it, whoever stops it and whenever. */
export function holding<L extends Pick<ResourceLedger, 'plan' | 'stopped'>>(
  ledger: L,
  sandbox: Pick<Sandbox, 'hold'>,
): L {
  const held = new Map<string, () => Promise<void>>()
  const over = (key: string) => {
    void held.get(key)?.()
    held.delete(key)
  }
  return {
    ...ledger,
    async plan(resource: ManagedResource) {
      if (!held.has(resource.key)) held.set(resource.key, sandbox.hold())
      const planned = await ledger.plan(resource)
      if (planned === 'conflict' || planned === 'closed') over(resource.key)
      return planned
    },
    async stopped(key: string, status: 'confirmed' | 'unconfirmed') {
      const recorded = await ledger.stopped(key, status)
      if (status === 'confirmed') over(key)
      return recorded
    },
  }
}
