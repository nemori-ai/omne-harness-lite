import type {
  Ahead,
  Forgotten,
  WriteEnd,
  WriteFate,
  WriteName,
} from '@omne-harness/workspace-contract'

/** One write of one tenant: its name, and what it was asked to do, by which the same one is known again. */
export type NamedWrite = Readonly<{ key: string; atMs: number; asked: string }>

type Taken = { readonly asked: string; readonly end: Promise<WriteEnd>; ended: boolean }
type Entry = Readonly<{ atMs: number; write: Taken | 'asked-about' }>
type Tenant = { forgottenMs: number; readonly entries: Map<string, Entry> }

export type Standing =
  | Readonly<{ kind: 'new' }>
  | Readonly<{ kind: 'asked-before' }>
  | Forgotten
  | Ahead
  | Readonly<{ kind: 'taken'; end: Promise<WriteEnd> }>
  | Readonly<{ kind: 'other' }>

export type WriteRegister = Readonly<{
  standing(tenant: string, write: NamedWrite): Standing
  /** Only for a write that stands as new. */
  take(tenant: string, write: NamedWrite, run: () => Promise<WriteEnd>): Promise<WriteEnd>
  /** Whatever is not here from now on was never done and is not taken up later. */
  fate(tenant: string, write: Pick<NamedWrite, 'key' | 'atMs'>): Promise<WriteFate>
  /** What was done for this tenant until then was done where nobody can be asked. */
  heldSince(tenant: string, sinceMs: number): void
  /** Keeps nothing of the tenant any more. */
  letGo(tenant: string): void
  settled(): Promise<void>
}>

export const nameKey = (instance: string, { id, atMs }: WriteName): string =>
  JSON.stringify([instance, id, atMs])

export function createWriteRegister(
  options: Readonly<{ now: () => number; remembered: number }>,
): WriteRegister {
  const { remembered } = options
  let latestMs = 0
  /** Never earlier than it was, so that no name it took can come to be ahead of it. */
  const now = (): number => (latestMs = Math.max(latestMs, options.now()))
  let since = now()
  const tenants = new Map<string, Tenant>()
  const running = new Set<Promise<WriteEnd>>()

  function of(tenant: string): Tenant {
    const known = tenants.get(tenant)
    if (known !== undefined) return known
    const made: Tenant = { forgottenMs: since, entries: new Map() }
    tenants.set(tenant, made)
    return made
  }

  const isForgotten = ({ forgottenMs }: Tenant, atMs: number) => atMs <= forgottenMs
  const forgotten = ({ forgottenMs }: Tenant): Forgotten => ({
    kind: 'forgotten',
    afterMs: forgottenMs,
  })

  /** One that is ahead goes first: up to when nothing is told of any more never comes to be later than it is. */
  function forgetOldest(held: Tenant): void {
    const nowMs = now()
    let oldest: readonly [string, Entry] | undefined
    for (const each of held.entries) {
      const [key, { atMs, write }] = each
      if (atMs > nowMs) return void held.entries.delete(key)
      const isOver = write === 'asked-about' || write.ended
      if (isOver && (oldest === undefined || atMs < oldest[1].atMs)) oldest = each
    }
    if (oldest === undefined) return
    held.entries.delete(oldest[0])
    held.forgottenMs = Math.max(held.forgottenMs, oldest[1].atMs)
  }

  function remember(held: Tenant, key: string, entry: Entry): void {
    held.entries.set(key, entry)
    if (held.entries.size > remembered) forgetOldest(held)
  }

  return {
    standing(tenant, { key, atMs, asked }) {
      const held = of(tenant)
      const write = held.entries.get(key)?.write
      if (write === undefined) {
        const nowMs = now()
        if (atMs > nowMs) return { kind: 'ahead', nowMs }
        return isForgotten(held, atMs) ? forgotten(held) : { kind: 'new' }
      }
      if (write === 'asked-about') return { kind: 'asked-before' }
      return write.asked === asked ? { kind: 'taken', end: write.end } : { kind: 'other' }
    },

    take(tenant, { key, atMs, asked }, run) {
      const end = run().catch((): WriteEnd => ({ kind: 'unknown' }))
      const taken: Taken = { asked, end, ended: false }
      running.add(end)
      void end.then(() => {
        taken.ended = true
        running.delete(end)
      })
      remember(of(tenant), key, { atMs, write: taken })
      return end
    },

    async fate(tenant, { key, atMs }) {
      const held = of(tenant)
      const write = held.entries.get(key)?.write
      if (write === undefined) {
        if (isForgotten(held, atMs)) return forgotten(held)
        remember(held, key, { atMs, write: 'asked-about' })
        return { kind: 'never-seen' }
      }
      return write === 'asked-about'
        ? { kind: 'never-seen' }
        : { kind: 'ended', end: await write.end }
    },

    heldSince(tenant, sinceMs) {
      const held = of(tenant)
      held.forgottenMs = Math.max(held.forgottenMs, sinceMs)
    },

    letGo(tenant) {
      if (tenants.delete(tenant)) since = now()
    },

    async settled() {
      while (running.size > 0) await Promise.all(running)
    },
  }
}
