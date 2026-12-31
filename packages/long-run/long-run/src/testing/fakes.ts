import type { Lifted, LongRunCaller, Quotes, Seen } from '@omne-harness/long-run-contract'
import type { Deps } from '../deps.ts'
import type { CitedCall, LiftAllowed, LineKind } from '../ports.ts'
import { createMemoryLongRunStore, type MemoryLongRunStore } from './memory-store.ts'

type Entry = Readonly<{ at: number }> &
  (
    | Readonly<{ kind: 'word'; text: string }>
    | Readonly<{ kind: 'change'; paths: readonly string[] }>
    | Readonly<{ kind: 'call'; ref: string; paths: readonly string[]; writes: boolean }>
  )

/** One tenant with one line, and everything around the books as a program can set it. */
export type World = Readonly<{
  deps: Deps
  store: MemoryLongRunStore
  caller: LongRunCaller
  says(text: string): void
  othersChange(...paths: string[]): void
  /** The agent made a call: it read these files, or wrote them. */
  calls(ref: string, paths: readonly string[], writes?: boolean): void
  told: { session: string; request: string; text: string; about: string }[]
  stopped: string[]
  /** Calls that are over. */
  ended: string[]
  notices: { id: string; text: string }[]
  changed: string[]
  wakes: string[]
  lifts: LiftAllowed[]
  historyReads(): number
  set: {
    allowed: boolean | 'unavailable'
    kind: LineKind
    history: boolean
    tell: 'sent' | 'refused' | 'unknown'
    stop: 'closed' | 'unknown'
    notice: 'settled' | 'unknown'
    lift: Lifted
    now: string
  }
}>

export const TENANT = 'tenant'
export const LINE = 'line'

export function createWorld(): World {
  const store = createMemoryLongRunStore()
  const entries: Entry[] = []
  const add = (
    entry:
      | Omit<Extract<Entry, { kind: 'word' }>, 'at'>
      | Omit<Extract<Entry, { kind: 'change' }>, 'at'>
      | Omit<Extract<Entry, { kind: 'call' }>, 'at'>,
  ) => void entries.push({ ...entry, at: entries.length + 1 } as Entry)
  let historyReads = 0
  const set: World['set'] = {
    allowed: true,
    kind: 'conversation',
    history: true,
    tell: 'sent',
    stop: 'closed',
    notice: 'settled',
    lift: 'lifted',
    now: '2026-12-31T08:00:00.000Z',
  }
  const world: Omit<World, 'deps'> = {
    store,
    caller: { tenant: TENANT, subject: 'agent' },
    says: text => add({ kind: 'word', text }),
    othersChange: (...paths) => add({ kind: 'change', paths }),
    calls: (ref, paths, writes = false) => add({ kind: 'call', ref, paths, writes }),
    told: [],
    stopped: [],
    ended: [],
    notices: [],
    changed: [],
    wakes: [],
    lifts: [],
    historyReads: () => historyReads,
    set,
  }
  const seenOf = (entry: Entry, writes: boolean): readonly Seen[] => {
    const at = String(entry.at)
    if (entry.kind === 'word') return [{ kind: 'word', at }]
    if (entry.kind === 'change') return [{ kind: 'change', at, paths: entry.paths }]
    return writes && entry.writes ? [{ kind: 'wrote', at, paths: entry.paths }] : []
  }
  const deps: Deps = {
    store,
    authority: {
      decide: async () =>
        set.allowed === 'unavailable' ? 'unavailable' : set.allowed ? 'permitted' : 'denied',
    },
    sessions: {
      kind: async () => ({ kind: 'read', value: set.kind }),
      async tell(_tenant, input) {
        if (set.tell !== 'sent') return set.tell
        if (!world.told.some(({ request }) => request === input.request)) world.told.push(input)
        return 'sent'
      },
    },
    history: {
      async since(_tenant, _session, after, writes) {
        historyReads += 1
        if (!set.history) return { kind: 'unavailable' }
        const seen = entries
          .filter(({ at }) => at > Number(after ?? 0))
          .flatMap(entry => seenOf(entry, writes))
        return { kind: 'read', value: { seen, at: String(entries.length) } }
      },
      quote: async (_tenant, _session, places) =>
        Object.fromEntries(
          Object.entries(places).flatMap(([id, at]) => {
            const entry = entries[Number(at) - 1]
            return entry?.kind === 'word' ? [[id, entry.text]] : []
          }),
        ) as Quotes,
    },
    calls: {
      async cited(_tenant, _session, refs, since) {
        const value = refs.flatMap((given): CitedCall[] => {
          const found = entries.find(entry => entry.kind === 'call' && entry.ref === given)
          return found?.kind === 'call' && found.at > Number(since)
            ? [{ given, ref: given, paths: found.paths }]
            : []
        })
        return { kind: 'read', value }
      },
      ended: async (_tenant, _session, calls) => ({
        kind: 'read',
        value: calls.filter(call => world.ended.includes(call)),
      }),
      async stop(_tenant, _session, call) {
        if (set.stop === 'closed') world.stopped.push(call)
        return set.stop
      },
    },
    handoffs: {
      async lift(_tenant, _session, allowed) {
        world.lifts.push(allowed)
        return set.lift
      },
    },
    notices: {
      async stuck(_tenant, { id, text }) {
        if (set.notice === 'settled') world.notices.push({ id, text })
        return set.notice
      },
    },
    changes: { changed: (_tenant, session) => void world.changed.push(session) },
    hints: { wake: tenant => void world.wakes.push(tenant) },
    clock: { now: () => set.now },
    beginning: () => '0',
    limits: { sendsOn: 3 },
  }
  return { ...world, deps }
}
