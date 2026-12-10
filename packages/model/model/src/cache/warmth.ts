import { dueOf, judgeKeepAlive, kept, type KeepAlivePolicy, type KeptEntry } from './keep-alive.ts'

/** The entry the last request of one chain left, and until when its caller wants it warm. */
export type Warmed = Readonly<{ key: string; entry: KeptEntry; untilMs: number | null }>
export type WarmthReport = Readonly<{
  key: string
  kind: `stopped ${'over' | 'spent' | 'late' | 'failed'}`
}>
export type WarmthPorts = Readonly<{
  policy: KeepAlivePolicy
  now(): number
  wait(untilMs: number, signal: AbortSignal): Promise<'elapsed' | 'cancelled'>
  load(): Promise<readonly Warmed[]>
  save(record: Warmed): Promise<void>
  drop(key: string): Promise<void>
  /** Sends the keep-alive of a chain, its nth since the last real request; false: the upstream did not answer it. */
  send(record: Warmed, nth: number): Promise<boolean>
  report?(event: WarmthReport): void
}>
export type WarmthSchedule = Readonly<{
  watch(record: Warmed): Promise<void>
  cool(key: string): Promise<void>
  superseded(key: string): Promise<void>
  resume(): Promise<void>
  close(): void
}>

/** Keeps each watched chain warm until its caller no longer wants it, a newer request takes its place, or a keep-alive may not go. */
export function createWarmthSchedule(ports: WarmthPorts): WarmthSchedule {
  const { policy } = ports
  const watching = new Map<string, AbortController>()
  let closed = false

  async function ended(record: Warmed, why: WarmthReport['kind'] | null): Promise<void> {
    watching.delete(record.key)
    await ports.drop(record.key)
    if (why !== null) ports.report?.({ key: record.key, kind: why })
  }
  async function sentOnce(record: Warmed): Promise<boolean> {
    try {
      return await ports.send(record, record.entry.sent + 1)
    } catch {
      return false
    }
  }
  async function keep(first: Warmed, mine: AbortController): Promise<void> {
    for (let record = first; ;) {
      const due = dueOf(record.entry, policy)
      if (due === null) return ended(record, 'stopped late')
      if ((await ports.wait(due, mine.signal)) !== 'elapsed' || watching.get(record.key) !== mine)
        return
      const now = ports.now()
      const verdict = judgeKeepAlive({
        now,
        entry: record.entry,
        policy,
        last: true,
        untilMs: record.untilMs,
      })
      if (verdict.kind === 'stop' && verdict.why !== 'not-last')
        return ended(record, `stopped ${verdict.why}`)
      if (!(await sentOnce(record))) return ended(record, 'stopped failed')
      if (watching.get(record.key) !== mine) return
      record = { ...record, entry: kept(record.entry, now) }
      await ports.save(record)
    }
  }
  function start(record: Warmed): void {
    watching.get(record.key)?.abort()
    const mine = new AbortController()
    watching.set(record.key, mine)
    void keep(record, mine).catch(() => watching.delete(record.key))
  }
  async function stop(key: string): Promise<void> {
    watching.get(key)?.abort()
    watching.delete(key)
    await ports.drop(key)
  }
  return {
    async watch(record) {
      if (closed) return
      await ports.save(record)
      start(record)
    },
    cool: stop,
    superseded: stop,
    async resume() {
      if (closed) return
      for (const record of await ports.load()) start(record)
    },
    close() {
      closed = true
      for (const each of watching.values()) each.abort()
      watching.clear()
    },
  }
}
