import { randomInt } from 'node:crypto'
import type { Clock, DrbId, DrbPorts, DrbServices, ResourceKinds } from '@omne-harness/drb-contract'
import { createDrbServices } from '@omne-harness/drb'
import { createChanges, observed, type DrbChangeListener } from './changes.ts'
import { createSqlDrbStore, type DrbSqlOptions } from './storage/store.ts'

export type DrbLocalOptions = Readonly<{
  sql: DrbSqlOptions
  kinds: ResourceKinds
  /** The ports as they are adapted now. */
  ports: () => DrbPorts
  clock: Clock
  /** A new identity, never one used before. By default `drb_` and 26 random lower-case letters and digits. */
  mint?: () => DrbId
  kindTimeoutMs: number
  report?: (error: unknown) => void
}>

export type DrbLocalApplication = Readonly<{
  services: DrbServices
  subscribe(listener: DrbChangeListener): () => void
  /** Stops admitting, lets what is in flight end, then ends the subscriptions. Facts stay. */
  close(): Promise<void>
}>

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** `drb_` and 26 letters and digits drawn from the system's secure random source. */
export function mintDrbId(): DrbId {
  const chars = Array.from({ length: 26 }, () => ALPHABET[randomInt(ALPHABET.length)])
  return `drb_${chars.join('')}` as DrbId
}

const STOPPED_REASON = 'the DRB provider is stopping'

function createLifetime() {
  const pending = new Set<Promise<unknown>>()
  let stopping = false
  return {
    get stopping() {
      return stopping
    },
    track<T>(work: Promise<T>): Promise<T> {
      pending.add(work)
      const done = () => void pending.delete(work)
      work.then(done, done)
      return work
    },
    async drain(): Promise<void> {
      stopping = true
      await Promise.allSettled(pending)
    },
  }
}

/** Wraps every operation of a face: once the stop began it answers `stopped`, and while it runs it is counted. */
function guarded<F extends object>(
  face: F,
  lifetime: ReturnType<typeof createLifetime>,
  stopped: unknown,
): F {
  const wrapped: Record<string, unknown> = {}
  for (const [name, operation] of Object.entries(face)) {
    const run = operation as (...args: unknown[]) => Promise<unknown>
    wrapped[name] = (...args: unknown[]) =>
      lifetime.stopping ? Promise.resolve(stopped) : lifetime.track(run(...args))
  }
  return wrapped as F
}

export function createDrbLocalApplication(options: DrbLocalOptions): DrbLocalApplication {
  const changes = createChanges(options.report ?? (() => {}))
  const store = observed(createSqlDrbStore(options.sql), changes)
  const services = createDrbServices({
    store,
    kinds: options.kinds,
    ports: options.ports,
    clock: options.clock,
    mint: options.mint ?? mintDrbId,
    kindTimeoutMs: options.kindTimeoutMs,
  })
  const lifetime = createLifetime()
  const basis = { kind: 'basis-unavailable', reason: STOPPED_REASON } as const
  const port = { kind: 'unavailable', reason: STOPPED_REASON } as const
  let closing: Promise<void> | undefined
  return {
    services: {
      manage: guarded(services.manage, lifetime, basis),
      use: guarded(services.use, lifetime, basis),
      operate: guarded(services.operate, lifetime, basis),
      close: guarded(services.close, lifetime, basis),
      attached: guarded(services.attached, lifetime, basis),
      selection: guarded(services.selection, lifetime, basis),
      outbox: guarded(services.outbox, lifetime, port),
    },
    subscribe: changes.subscribe,
    close() {
      closing ??= (async () => {
        await lifetime.drain()
        changes.close()
      })()
      return closing
    },
  }
}
