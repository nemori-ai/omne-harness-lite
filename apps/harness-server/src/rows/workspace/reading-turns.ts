import type { TimeSource } from '@omne-harness/time-source'
import type { WorkspaceContents } from '@omne-harness/workspace-contract'

/** `waitMs`: of one ask of a port, for everything it reads together. */
export type ReadingLimits = Readonly<{
  maxConcurrent: number
  perTenant: number
  perCall: number
  waitMs: number
}>
export type PortContents = Pick<WorkspaceContents, 'list' | 'read' | 'find' | 'spelled'>
/** Whose ask of a port it is: `call` is the call it is made in, aborted once that is over. */
export type Reader = Readonly<{ tenant: string; call: AbortSignal }>
export type ReadingTurns = <T>(
  reader: Reader,
  ask: (contents: PortContents) => Promise<T>,
) => Promise<T>

const unread = (diagnostic: string) => Object.freeze({ kind: 'unavailable' as const, diagnostic })
const TOO_LONG = unread('too many files are being read for plugins now; ask again')
const OVER = unread('the call it was asked in is over')
type Stopped = typeof TOO_LONG

type Waiter = (isIn: boolean) => void
type Call = { running: number; readonly queue: Set<Waiter> }
type Tenant = { running: number; readonly calls: Map<AbortSignal, Call> }

const lastly = <K, V>(all: Map<K, V>, key: K, value: V): void => {
  all.delete(key)
  all.set(key, value)
}

/** The turns of the whole process: the tenants take them one after the other, so do the calls of a tenant, and neither gets more than its part. */
class Turns {
  readonly #limits: ReadingLimits
  readonly #waiting = new Map<string, Tenant>()
  #running = 0

  constructor(limits: ReadingLimits) {
    this.#limits = limits
  }

  #next(): Readonly<{ tenant: Tenant; call: Call; waiter: Waiter }> | null {
    const { perTenant, perCall } = this.#limits
    for (const [id, tenant] of this.#waiting) {
      if (tenant.running >= perTenant) continue
      for (const [key, call] of tenant.calls) {
        const [waiter] = call.queue
        if (waiter === undefined || call.running >= perCall) continue
        call.queue.delete(waiter)
        lastly(tenant.calls, key, call)
        lastly(this.#waiting, id, tenant)
        return { tenant, call, waiter }
      }
    }
    return null
  }

  #letIn(): void {
    while (this.#running < this.#limits.maxConcurrent) {
      const next = this.#next()
      if (next === null) return
      this.#running += 1
      next.tenant.running += 1
      next.call.running += 1
      next.waiter(true)
    }
  }

  #forgetIdle({ tenant: id, call: key }: Reader): void {
    const tenant = this.#waiting.get(id)
    const call = tenant?.calls.get(key)
    if (call?.running === 0 && call.queue.size === 0) tenant?.calls.delete(key)
    if (tenant?.calls.size === 0) this.#waiting.delete(id)
  }

  enter({ tenant: id, call: key }: Reader, waiter: Waiter): void {
    const tenant: Tenant = this.#waiting.get(id) ?? { running: 0, calls: new Map() }
    const call: Call = tenant.calls.get(key) ?? { running: 0, queue: new Set() }
    this.#waiting.set(id, tenant)
    tenant.calls.set(key, call)
    call.queue.add(waiter)
    this.#letIn()
  }

  giveUp(reader: Reader, waiter: Waiter): void {
    this.#waiting.get(reader.tenant)?.calls.get(reader.call)?.queue.delete(waiter)
    this.#forgetIdle(reader)
    waiter(false)
  }

  leave(reader: Reader): void {
    const tenant = this.#waiting.get(reader.tenant)!
    this.#running -= 1
    tenant.running -= 1
    tenant.calls.get(reader.call)!.running -= 1
    this.#forgetIdle(reader)
    this.#letIn()
  }
}

/** Every read made for the code of a plugin takes a turn. Once its ask has lasted too long, or the call it is made in is over, what of it still waits is not read. */
export function readingInTurn(
  contents: PortContents,
  limits: ReadingLimits,
  time: Pick<TimeSource, 'after'>,
): ReadingTurns {
  const turns = new Turns(limits)
  return async (reader, ask) => {
    const waiting = new Set<Waiter>()
    let stopped: Stopped | null = null
    const stop = (why: Stopped) => {
      stopped ??= why
      for (const waiter of [...waiting]) turns.giveUp(reader, waiter)
    }
    const entered = () =>
      new Promise<boolean>(resolve => {
        const waiter: Waiter = isIn => {
          waiting.delete(waiter)
          resolve(isIn)
        }
        waiting.add(waiter)
        turns.enter(reader, waiter)
      })
    async function inTurn<T>(read: () => Promise<T>): Promise<T | Stopped> {
      if (stopped !== null || !(await entered())) return stopped ?? TOO_LONG
      try {
        return await read()
      } finally {
        turns.leave(reader)
      }
    }

    const cancel = time.after(limits.waitMs, () => stop(TOO_LONG), { background: true })
    const over = () => stop(OVER)
    reader.call.addEventListener('abort', over, { once: true })
    if (reader.call.aborted) over()
    try {
      return await ask({
        list: (at, asked) => inTurn(() => contents.list(at, asked)),
        read: (at, range) => inTurn(() => contents.read(at, range, reader.call)),
        find: (at, asked) => inTurn(() => contents.find(at, asked)),
        spelled: at => inTurn(() => contents.spelled(at)),
      })
    } finally {
      cancel()
      reader.call.removeEventListener('abort', over)
    }
  }
}
