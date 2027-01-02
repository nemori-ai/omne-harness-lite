import type { At } from '@omne-harness/guardian-contract'
import { createOrigins, createSaid, createSessionLogs } from '../src/index.ts'
import type { CameFrom, Found, LogEntry, SessionReads } from '../src/index.ts'

export const at = (session = 'work'): At => ({ tenant: 'tenant-1', session })
const text = (words: string) => ({ kind: 'text', text: words })
/** A text a result holds for a person alone: an app draws it, and no model is given it. */
export const forPerson = (words: string) => ({
  ...text(words),
  visibility: { toHuman: true, toModel: false },
})
type Given = string | ReturnType<typeof forPerson>

/** Logs in memory, written as Session writes them. */
export function world() {
  const logs = new Map<string, LogEntry[]>()
  const from = new Map<string, CameFrom | null>()
  const state = {
    time: 1000,
    unreadable: new Set<string>(),
    found: undefined as Found | null | undefined,
    reads: [] as { session: string; entry: string | null }[],
  }
  const write = (session: string, kind: string, payload: unknown) => {
    const log = logs.get(session) ?? []
    logs.set(session, log)
    state.time += 1
    const entry = { id: `${session}-${String(log.length)}`, kind, atMs: state.time, payload }
    log.push(entry)
    return entry.id
  }
  const input = (
    words: string | readonly unknown[],
    { session = 'work', source = 'session.member', role = 'user', name = '' } = {},
  ) => {
    const blocks = typeof words === 'string' ? [text(words)] : words
    const id = write(session, `message.${role}`, { message: { role, blocks } })
    write(session, 'intake.routed', { input: name || `input-${id}`, source: { name: source } })
    return id
  }
  const says = (words: string, session = 'work') =>
    write(session, 'message.assistant', { message: { role: 'assistant', blocks: [text(words)] } })
  let calls = 0
  const calling = (tool: string, given: unknown, session = 'work') => {
    const callId = `call-${String((calls += 1))}`
    const call = { kind: 'tool_call', callId, name: tool, arguments: given }
    write(session, 'message.assistant', { message: { role: 'assistant', blocks: [call] } })
    return (result: Given | readonly Given[], outcome?: string) =>
      write(session, 'message.tool', {
        message: {
          role: 'tool',
          blocks: [
            { kind: 'tool_result', callId, ...(outcome === undefined ? {} : { outcome }) },
            ...[result].flat().map(each => (typeof each === 'string' ? text(each) : each)),
          ],
        },
      })
  }
  const reads: SessionReads = {
    async after({ session }, entry, kinds) {
      state.reads.push({ session, entry })
      if (state.unreadable.has(session)) return null
      const log = logs.get(session) ?? []
      const start = entry === null ? 0 : log.findIndex(({ id }) => id === entry) + 1
      return log.slice(start).filter(({ kind }) => kinds.includes(kind))
    },
    cameFrom: async ({ session }) => {
      const known = from.get(session)
      return known === undefined ? { kind: 'main' } : known
    },
    async find({ session }, value) {
      if (state.found !== undefined) return state.found
      const hits = (logs.get(session) ?? [])
        .filter(({ payload }) => JSON.stringify(payload).includes(value))
        .map(({ id, kind, atMs }) => ({ entry: id, kind, atMs }))
      return { hits: hits.toReversed(), whole: true }
    },
    async entry({ session }, id) {
      return (logs.get(session) ?? []).find(each => each.id === id) ?? null
    },
  }
  const read = createSessionLogs(reads, (source, told) =>
    source === 'session.others' ? told.split('\n') : null,
  )
  const words = createSaid(reads, read)
  const originsOf = createOrigins(reads)
  return {
    state,
    from,
    write,
    input,
    says,
    calling,
    log: read,
    words: (session?: string) => words.read(at(session)),
    async said(session?: string) {
      const found = await words.read(at(session))
      return found === 'unavailable' ? found : found.said.map(each => each.text)
    },
    async origins(...values: readonly string[]) {
      const [found, log] = await Promise.all([words.read(at()), read.read(at())])
      if (found === 'unavailable' || log === null) throw new Error('unreadable')
      return originsOf(at(), values, found.said, log)
    },
  }
}
