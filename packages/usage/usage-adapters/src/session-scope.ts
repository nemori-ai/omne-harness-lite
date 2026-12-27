// A session as consumer scopes: its executions (agent) and compactions (compaction provider), rebuilt
// from its history, and the calls of the owners whose work is the session itself (Models, goal judging, browser reranking).
import { decodeCompactionTaskId, encodeCompactionTaskRef } from '@omne-harness/agent-contract'
import type { JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { HistoryEntry, SessionHistory, SessionId } from '@omne-harness/session-contract'
import type { UsageConsumer, UsageSessionScope } from '@omne-harness/usage-contract'

export type ScopeOwners = Readonly<{
  agent: string
  compaction: string
  sessionWork: readonly string[]
}>

const KINDS = [
  'run.started',
  'message.compaction',
  'session.child-recorded',
  'session.opened',
] as const

/** A text at a path of keys in the typed JSON tree of a history payload; null when it is not there. */
function textAt(value: JsonValue, ...path: readonly string[]): string | null {
  let at: JsonValue | undefined = value
  for (const key of path)
    at = at?.kind === 'object' ? at.entries.find(entry => entry.key === key)?.value : undefined
  return at?.kind === 'string' && at.value !== '' ? at.value : null
}

/** The work a compaction's summary call is consumed under, rebuilt from the compacted message. */
function compactionWork(entry: HistoryEntry, tenant: TenantId): string | null {
  const authority = textAt(entry.payload, 'message', 'derivation', 'owner')
  const task = textAt(entry.payload, 'message', 'derivation', 'record')
  const requestDigest = textAt(entry.payload, 'message', 'derivation', 'digest')
  if (authority === null || task === null || requestDigest === null) return null
  const id = decodeCompactionTaskId(task)
  if ('failure' in id) return null
  const work = encodeCompactionTaskRef({ authority, tenant, task: id.ok, requestDigest })
  return 'ok' in work ? work.ok : null
}

function readOf(
  entries: readonly HistoryEntry[],
  tenant: TenantId,
  session: string,
  owners: ScopeOwners,
): Readonly<{
  consumers: readonly UsageConsumer[]
  current: UsageConsumer | null
  children: readonly string[]
}> {
  const executions = new Set<string>()
  const current = new Set<string>()
  const compactions = new Set<string>()
  const children = new Set<string>()
  for (const entry of entries) {
    if (entry.kind === 'session.opened') current.clear()
    const execution = entry.kind === 'run.started' ? textAt(entry.payload, 'execution') : null
    if (execution !== null) {
      executions.add(execution)
      current.add(execution)
    }
    const work = entry.kind === 'message.compaction' ? compactionWork(entry, tenant) : null
    if (work !== null) compactions.add(work)
    const child = entry.kind === 'session.child-recorded' ? textAt(entry.payload, 'child') : null
    if (child !== null) children.add(child)
  }
  const consumers: UsageConsumer[] = []
  const agent = (works: ReadonlySet<string>): UsageConsumer[] =>
    works.size === 0 ? [] : [{ owner: owners.agent, works: [...works], session }]
  consumers.push(...agent(executions))
  if (compactions.size > 0)
    consumers.push({ owner: owners.compaction, works: [...compactions], session })
  for (const owner of owners.sessionWork) consumers.push({ owner, works: [session], session })
  return { consumers, current: agent(current)[0] ?? null, children: [...children] }
}

type Read = Outcome<HistoryEntry[] | null, Readonly<{ kind: 'unavailable'; diagnostic: string }>>

async function entriesOf<P>(
  history: SessionHistory<P>,
  access: Readonly<{ principal: P; tenant: TenantId; session: SessionId }>,
  pageBytes: number,
): Promise<Read> {
  const entries: HistoryEntry[] = []
  try {
    let page = await history.begin({
      ...access,
      kinds: KINDS,
      from: null,
      direction: 'forward',
      pageBytes,
    })
    while (true) {
      if ('failure' in page) {
        const { failure } = page
        if (failure.kind === 'denied' || failure.kind === 'invalid') return succeed(null)
        const why = 'diagnostic' in failure ? `: ${failure.diagnostic}` : ''
        return fail({
          kind: 'unavailable',
          diagnostic: `the session history answered ${failure.kind}${why}`,
        })
      }
      for (const entry of page.ok.entries) entries.push(entry)
      if (page.ok.exhausted || page.ok.next === null) return succeed(entries)
      page = await history.next({ ...access, cursor: page.ok.next })
    }
  } catch {
    return fail({ kind: 'unavailable', diagnostic: 'the session history threw' })
  }
}

/** The session and every session it dispatched, breadth first, each read once; a gone one passed over. */
export function sessionUsageScope<P>(
  read: () => SessionHistory<P> | undefined,
  input: Readonly<{ owners: ScopeOwners; pageBytes: number; maxSessions: number }>,
): UsageSessionScope<P> {
  return {
    async resolve({ principal, tenant, session }) {
      const history = read()
      if (history === undefined)
        return fail({ kind: 'unavailable', diagnostic: 'the session history is not here' })
      const consumers: UsageConsumer[] = []
      let current: UsageConsumer | null = null
      const seen = new Set([session])
      const queue = [session]
      for (let at = 0; at < queue.length; at += 1) {
        const which = queue[at] as string
        const access = { principal, tenant, session: which as SessionId }
        const entries = await entriesOf(history, access, input.pageBytes)
        if ('failure' in entries) return entries
        if (entries.ok === null) {
          if (which === session) return succeed({ kind: 'absent' })
          continue
        }
        const found = readOf(entries.ok, tenant, which, input.owners)
        consumers.push(...found.consumers)
        if (which === session) current = found.current
        for (const child of found.children) {
          if (seen.has(child)) continue
          if (seen.size >= input.maxSessions)
            return fail({
              kind: 'unavailable',
              diagnostic: `the session dispatched more than ${String(input.maxSessions)} sessions`,
            })
          seen.add(child)
          queue.push(child)
        }
      }
      return succeed({ kind: 'found', consumers, current })
    },
  }
}
