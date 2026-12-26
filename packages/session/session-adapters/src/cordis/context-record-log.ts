import type { Context } from '@deepseek-ai/cordis'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import type {
  EntryId,
  HistoryEntry,
  HistoryPage,
  SessionAccess,
  SessionFailure,
  SessionId,
} from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import { targetOf, type ContextRecord, type RecordedCommit } from './context-commits.ts'

const MAX_PAGES = 10000

type Bound = Readonly<{ tenant: TenantId; session: SessionId }>

export interface SessionContextTranslation {
  readonly kinds: readonly string[]
  commitOf(
    entry: HistoryEntry,
    session: Readonly<{ tenant: TenantId }>,
  ): Outcome<RecordedCommit | null, string>
}

export type ScopeRecords = Readonly<{ scope: ScopeRef; records: readonly ContextRecord[] }>

/** The context records of a session after an entry, by scope, and the entry the next read goes on after. */
export type RecordsRead<P> =
  | Readonly<{
      kind: 'read'
      principal: P
      scopes: ReadonlyMap<string, ScopeRecords>
      through: EntryId | null
    }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type ReadRecords<P> = (bound: Bound, after: EntryId | null) => Promise<RecordsRead<P>>

export function describe(cause: unknown): string {
  try {
    return cause instanceof Error ? cause.message : String(cause)
  } catch {
    return 'a thrown value that has no text'
  }
}

async function pageOf(
  call: () => Promise<Outcome<HistoryPage, SessionFailure>>,
): Promise<Outcome<HistoryPage, string>> {
  try {
    const answer = await call()
    return 'ok' in answer ? answer : fail(`the history read answered ${answer.failure.kind}`)
  } catch (cause) {
    return fail(`the history read threw: ${describe(cause)}`)
  }
}

export async function readEntries<P>(
  ctx: Context,
  access: SessionAccess<P>,
  asked: Readonly<{ kinds: readonly string[]; pageBytes: number; after: EntryId | null }>,
): Promise<Outcome<readonly HistoryEntry[], string>> {
  const { kinds, pageBytes, after } = asked
  const entries: HistoryEntry[] = []
  const first = { ...access, kinds, pageBytes }
  let page = await pageOf(() =>
    after === null
      ? ctx[sessionKey].history.begin({ ...first, from: null, direction: 'forward' })
      : ctx[sessionKey].history.since({ ...first, after }),
  )
  for (let pages = 1; ; pages++) {
    if ('failure' in page) return page
    entries.push(...page.ok.entries)
    if (page.ok.exhausted) return succeed(entries)
    const cursor = page.ok.next
    if (cursor === null || pages >= MAX_PAGES)
      return fail('the history read ended before it was exhausted')
    page = await pageOf(() => ctx[sessionKey].history.next({ ...access, cursor }))
  }
}

export function recordReader<P>(
  ctx: Context,
  input: Readonly<{
    translation: SessionContextTranslation
    pageBytes: number
    principalOf(bound: Bound): Promise<Outcome<P, string>>
    defect(line: string): void
  }>,
): ReadRecords<P> {
  function groupByScope(
    entries: readonly HistoryEntry[],
    bound: Bound,
  ): Outcome<Map<string, ScopeRecords>, string> {
    const scopes = new Map<string, { scope: ScopeRef; records: ContextRecord[] }>()
    for (const entry of entries) {
      let translated: Outcome<RecordedCommit | null, string>
      try {
        translated = input.translation.commitOf(entry, { tenant: bound.tenant })
      } catch (cause) {
        translated = fail(`the translation threw: ${describe(cause)}`)
      }
      if ('failure' in translated) return fail(`entry ${entry.id}: ${translated.failure}`)
      const commit = translated.ok
      if (commit === null) continue
      const target = targetOf(commit)
      if (!tenantEquals(target.tenant, bound.tenant))
        return fail(`entry ${entry.id} names another tenant than its session`)
      const group = scopes.get(target.scope.ref) ?? { scope: target.scope, records: [] }
      group.records.push({ entry: entry.id, input: commit })
      scopes.set(target.scope.ref, group)
    }
    return succeed(scopes)
  }

  return async (bound, after) => {
    const principal = await input.principalOf(bound)
    if ('failure' in principal) return { kind: 'unavailable', diagnostic: principal.failure }
    const access = { principal: principal.ok, tenant: bound.tenant, session: bound.session }
    const { kinds } = input.translation
    const entries = await readEntries(ctx, access, { kinds, pageBytes: input.pageBytes, after })
    if ('failure' in entries) return { kind: 'unavailable', diagnostic: entries.failure }
    const scopes = groupByScope(entries.ok, bound)
    if ('failure' in scopes) {
      input.defect(`translation defect: ${scopes.failure}`)
      return { kind: 'unavailable', diagnostic: `translation defect: ${scopes.failure}` }
    }
    const through = entries.ok.at(-1)?.id ?? after
    return { kind: 'read', principal: principal.ok, scopes: scopes.ok, through }
  }
}
