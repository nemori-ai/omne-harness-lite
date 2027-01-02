import type { Exchange } from '@omne-harness/im-contract'
import type { Deps } from './deps.ts'
import type { StoreRead, WriteCommand, WriteResult } from './command.ts'

const ATTEMPTS = 5
export const later = (now: string, ms: number): string =>
  new Date(Date.parse(now) + ms).toISOString()
const LOOKS_AT_MOST = 20
const soonest = (...times: readonly (string | null)[]): string | null =>
  times.reduce((a, b) => (a === null || (b !== null && b < a) ? b : a), null)

/** What every operation on the register is made of. */
export function createRegister({ store, clock, limits, wake, changes }: Deps) {
  /** When the round that answers is looked at again: soon at first, and then as long after as it goes on already. */
  function looksAgain({ lastAt }: Exchange): string {
    const goesOnFor = Date.parse(clock.now()) - Date.parse(lastAt)
    const most = LOOKS_AT_MOST * limits.jobMs
    return later(clock.now(), Math.min(Math.max(goesOnFor, limits.jobMs), most))
  }

  /** When an exchange is to be looked after: as soon as it was quiet for a little while, and when it was quiet for days. */
  function dueOf(exchange: Exchange): string | null {
    if (exchange.state === 'over') return null
    if (exchange.draft !== undefined) return clock.now()
    const isWatched = exchange.watched !== undefined && exchange.state === 'talking'
    const quiet = soonest(
      later(exchange.lastAt, limits.quietMs),
      isWatched ? looksAgain(exchange) : null,
    )
    const isWaiting = exchange.handing !== null || exchange.given < exchange.heard
    if (exchange.state !== 'talking' || !isWaiting) return quiet
    const full = exchange.heard - exchange.given >= limits.gather
    return soonest(quiet, full ? clock.now() : later(exchange.lastAt, limits.gatherMs))
  }

  async function write(
    tenant: string,
    command: WriteCommand,
  ): Promise<WriteResult | 'unavailable' | 'unknown'> {
    const { exchange, account } = command
    const due = exchange === undefined ? {} : { due: command.due ?? dueOf(exchange) }
    const answer = await store
      .write(tenant, { ...command, ...due })
      .catch(() => ({ kind: 'unknown' }) as const)
    if (answer.kind !== 'committed') return answer.kind === 'unknown' ? 'unknown' : 'unavailable'
    if (answer.value === 'written') {
      wake(tenant)
      // What is only looked after again later looks the same to everybody.
      const isShown = exchange !== undefined && command.due === undefined
      if (isShown || account?.note.standing !== undefined) changes.changed(tenant)
    }
    return answer.value
  }

  /** Decides on what is there, and decides anew when somebody else wrote meanwhile. `decide` gives back undefined where nothing is to be written. */
  async function change<T>(
    tenant: string,
    id: string,
    decide: (now: Exchange) => Promise<Readonly<{ command?: WriteCommand; answer: T }>>,
  ): Promise<StoreRead<T | null>> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const read = await store.exchange(tenant, id)
      if (read.kind !== 'read') return read
      if (read.value === null) return { kind: 'read', value: null }
      const { command, answer } = await decide(read.value)
      if (command === undefined) return { kind: 'read', value: answer }
      const written = await write(tenant, command)
      if (written === 'written' || written === 'repeated') return { kind: 'read', value: answer }
      if (written !== 'stale') return { kind: 'unavailable' }
    }
    return { kind: 'unavailable' }
  }
  return { write, change, looksAgain, attempts: ATTEMPTS }
}
export type Register = ReturnType<typeof createRegister>
