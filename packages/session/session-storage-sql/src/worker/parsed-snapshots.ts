import type { WorkSnapshot } from '@omne-harness/session-contract'
import { readCoveringHead, type CoveringSnapshot } from './log.ts'
import { assemble, deepFreeze, type StoredState } from './state-rows.ts'

export const PARTICIPANT_SNAPSHOT_SESSIONS = 256
export const PARTICIPANT_SNAPSHOT_TEXT = 64 * 1024 * 1024

type ParsedEntry = Readonly<{
  covered: bigint
  text: string
  bytes: number
  snapshot: WorkSnapshot
}>

// Reuse a kept snapshot only when the head text equals the one it was kept with, not on revision alone: a revision does not tell databases apart and a rolled-back write can leave a revision that is written again with other content.
export class ParsedSnapshots {
  private readonly entries = new Map<string, ParsedEntry>()
  private readonly sessions: number
  private readonly textLimit: number
  private held = 0

  constructor(
    sessions: number = PARTICIPANT_SNAPSHOT_SESSIONS,
    textLimit: number = PARTICIPANT_SNAPSHOT_TEXT,
  ) {
    this.sessions = sessions
    this.textLimit = textLimit
  }

  readonly covering: CoveringSnapshot = (port, tenant, session, tail) => {
    const key = JSON.stringify([tenant, session])
    const kept = this.entries.get(key)
    if (kept !== undefined) this.forget(key, kept)
    const read = readCoveringHead(port, tenant, session, tail)
    if (read === 'behind') return read
    if (kept !== undefined && kept.text === read) {
      this.keep(key, { ...kept, covered: tail })
      return kept.snapshot
    }
    const stored = assemble(port, tenant, session, read)
    const snapshot = deepFreeze(stored.snapshot)
    this.keep(key, { covered: tail, text: read, bytes: stored.layout.bytes, snapshot })
    return snapshot
  }

  wrote(tenant: string, session: string, covered: bigint, stored: StoredState): void {
    const key = JSON.stringify([tenant, session])
    const kept = this.entries.get(key)
    if (kept !== undefined) this.forget(key, kept)
    const { head, bytes } = stored.layout
    this.keep(key, { covered, text: head, bytes, snapshot: deepFreeze(stored.snapshot) })
  }

  peek(tenant: string, session: string): ParsedEntry | undefined {
    return this.entries.get(JSON.stringify([tenant, session]))
  }

  get size(): Readonly<{ sessions: number; text: number }> {
    return { sessions: this.entries.size, text: this.held }
  }

  clear(): void {
    this.entries.clear()
    this.held = 0
  }

  private forget(key: string, entry: ParsedEntry): void {
    this.entries.delete(key)
    this.held -= entry.bytes
  }

  private keep(key: string, entry: ParsedEntry): void {
    if (this.sessions <= 0 || entry.bytes > this.textLimit) return
    this.entries.set(key, entry)
    this.held += entry.bytes
    for (const [oldest, old] of this.entries) {
      if (this.entries.size <= this.sessions && this.held <= this.textLimit) break
      this.forget(oldest, old)
    }
  }
}

export const parsedSnapshots = new ParsedSnapshots()
