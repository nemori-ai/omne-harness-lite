import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { PrincipalVerifier } from '@omne-harness/identity'
import { writeJsonText } from '@omne-harness/json-text'
import { workspaceCodec, type Access } from '@omne-harness/legal-identity'
import type {
  SessionDirectory,
  SessionFailure,
  SessionHistory,
  SessionId,
  SessionListFilter,
  SessionListItem,
  SessionListPage,
  EntryId,
  HistoryPage,
} from '@omne-harness/session-contract'
import { sessionKey, sessionSearchKey } from '@omne-harness/session-cordis-contract/cordis'
import type {
  HistorySearch,
  HistorySearchFailure,
  SearchQuery,
  Snippet,
} from '@omne-harness/session-search'
import {
  attachSessions,
  type BoundSessions,
  type SessionsFailure,
  type SessionsListInput,
  type SessionSummary,
} from '@omne-harness/session-tools'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import type { WorkspaceInstances } from '@omne-harness/workspace-contract'
import { workspaceInstancesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { LOCAL_HISTORY_KINDS } from '../../local/operator-defaults.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { placeOfDirectory } from '../workspace/place-of.ts'
import { domainCallerOf } from './domain-caller.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>
type Instances = Pick<WorkspaceInstances<unknown>, 'enclosing'>
export type SessionsBindingPorts = Readonly<{
  verifier(): PrincipalVerifier | undefined
  directory(): SessionDirectory<unknown> | undefined
  history(): SessionHistory<unknown> | undefined
  search(): HistorySearch<unknown> | undefined
  instances(): Instances | undefined
}>

/** `show` finds one session by walking the two lists; past this many pages it stops and says so. */
const SHOW_PAGES = 20
const SHOW_PAGE = 100
const MESSAGES_BEFORE = 2
const absent = (what: string) => ({
  failure: { kind: 'unavailable', diagnostic: `${what} is not available` } as const,
})

function failureOf(failure: SessionFailure | HistorySearchFailure): SessionsFailure {
  switch (failure.kind) {
    case 'denied':
      return { kind: 'denied' }
    case 'not-found':
      return { kind: 'not-found' }
    case 'invalid':
      return { kind: 'invalid', field: failure.field, reason: failure.reason }
    case 'limited':
      return { kind: 'limited' }
    case 'unavailable':
      return { kind: 'unavailable', diagnostic: failure.diagnostic }
    default:
      return { kind: 'unavailable', diagnostic: `the session answered ${failure.kind}` }
  }
}

const summaryOf = (item: SessionListItem): SessionSummary => ({
  session: item.session,
  title: item.title,
  state: item.lifecycle,
  createdAt: item.createdAt,
  lastActivityAt: item.lastActivityAt,
  archivedAt: item.archivedAt,
  archivedBy: item.archivedBy,
  relation: item.relation.kind,
  parent: item.relation.kind === 'child' ? item.relation.parent : null,
  origin: item.relation.kind === 'handoff' ? item.relation.origin : null,
  depth: item.depth,
  attendance: item.attendance,
  definition: item.definition,
})
/** What the list narrows by, as the directory reads it: what was not given narrows nothing. */
function filterOf(input: SessionsListInput): SessionListFilter {
  const { relation, parent, attendance, definition } = input
  return {
    ...(relation === null ? {} : { kind: relation }),
    ...(parent === null ? {} : { parent: parent as SessionId }),
    ...(attendance === null ? {} : { attendance }),
    ...(definition === null ? {} : { definition }),
  }
}
const pageOf = (page: SessionListPage) => ({
  items: page.items.map(summaryOf),
  next: page.next,
  complete: page.completeness === 'complete',
})
function namedAs(failure: SessionsFailure, start: 'after' | 'at' | null): SessionsFailure {
  const renamed = start !== null && failure.kind === 'invalid' && failure.field === 'from'
  return renamed ? { ...failure, field: start } : failure
}

const millisOf = (instant: string | null) => (instant === null ? null : Date.parse(instant))
const isoOf = (millis: number | null) =>
  millis === null || Number.isNaN(new Date(millis).getTime())
    ? null
    : new Date(millis).toISOString()

/** Which session of the thread each entry of a page is of: the page says it of its earliest, and each one that opens says so. */
function segmentsOf({ entries, segment = 1 }: HistoryPage): readonly number[] {
  const backward = entries.length > 1 && BigInt(entries[0]!.id) > BigInt(entries.at(-1)!.id)
  const written = backward ? entries.toReversed() : entries
  let current = segment
  const told = written.map(({ kind }, at) =>
    at > 0 && kind === 'session.opened' ? (current += 1) : current,
  )
  return backward ? told.reverse() : told
}

const textOf = ({ before, match, after, rest = [] }: Snippet): string =>
  before + match + after + rest.map(piece => piece.match + piece.after).join('')

type Listing = (after: string | null) => ReturnType<SessionDirectory<unknown>['list']>

async function findIn(
  list: Listing,
  session: string,
): Promise<
  Readonly<{ found: SessionListItem }> | Readonly<{ failure: SessionsFailure }> | 'absent'
> {
  let after: string | null = null
  for (let pages = 0; pages < SHOW_PAGES; pages++) {
    const page = await list(after)
    if ('failure' in page) return { failure: failureOf(page.failure) }
    const found = page.ok.items.find(item => item.session === session)
    if (found !== undefined) return { found }
    if (page.ok.next === null) return 'absent'
    after = page.ok.next
  }
  return { failure: { kind: 'limited' } }
}

type Begin = (
  from: string | null,
  way: 'forward' | 'backward',
  bytes: number,
) => ReturnType<SessionHistory<unknown>['begin']>

/** A page that goes forward from the last few messages before a position, the entry there in it. */
async function readAround(begin: Begin, at: string, bytes: number): ReturnType<Begin> {
  const back = await begin(at, 'backward', Math.ceil(bytes / 4))
  if ('failure' in back) return back
  const { entries } = back.ok
  const said = entries.filter(({ kind }) => kind.startsWith('message.')).slice(0, MESSAGES_BEFORE)
  const first = said.at(-1)
  if (first === undefined) return begin(null, 'forward', bytes)
  const page = await begin(first.id, 'forward', bytes)
  if ('failure' in page) return page
  const segment = segmentsOf(back.ok)[entries.indexOf(first)]!
  return { ok: { ...page.ok, segment, entries: [first, ...page.ok.entries] } }
}

const NO_WORKSPACE = 'no workspace of yours holds such a directory'

/** The id the index keeps for a workspace given by its id or by a directory of it. */
async function workspaceNamed(
  instances: Instances | undefined,
  access: Access<unknown>,
  given: string | null,
): Promise<Readonly<{ ok: string | null }> | Readonly<{ failure: SessionsFailure }>> {
  if (given === null || !isAbsolute(given)) return { ok: given }
  const place = await placeOfDirectory(instances, access, given)
  if (place.kind === 'unavailable') return { failure: place }
  const id = place.value === null ? null : workspaceCodec.encode(place.value.workspace)
  return id?.ok === true
    ? { ok: id.value }
    : { failure: { kind: 'invalid', field: 'workspace', reason: NO_WORKSPACE } }
}

export function createBoundSessions(parent: Parent, ports: SessionsBindingPorts): BoundSessions {
  const { principal, tenant } = parent
  // Only a verified session work principal of this tenant reads; the access check then decides.
  const admitted = async () =>
    (await domainCallerOf(ports.verifier(), principal, tenant)) !== undefined
  const access = { principal, tenant }
  return {
    async list(input) {
      const { archived, title, cursor, limit } = input
      const directory = ports.directory()
      if (directory === undefined) return absent('the session directory')
      if (!(await admitted())) return { failure: { kind: 'denied' } }
      const asked = { ...access, after: cursor, limit, filter: filterOf(input) }
      const page = archived
        ? await directory.listArchived({
            ...asked,
            from: null,
            to: null,
            by: null,
            titleContains: title,
          })
        : await directory.list({ ...asked, ...(title === null ? {} : { titleContains: title }) })
      return 'failure' in page ? { failure: failureOf(page.failure) } : { ok: pageOf(page.ok) }
    },
    async show(session) {
      const directory = ports.directory()
      if (directory === undefined) return absent('the session directory')
      if (!(await admitted())) return { failure: { kind: 'denied' } }
      const lists: readonly Listing[] = [
        after => directory.list({ ...access, after, limit: SHOW_PAGE }),
        after =>
          directory.listArchived({
            ...access,
            after,
            limit: SHOW_PAGE,
            from: null,
            to: null,
            by: null,
            titleContains: null,
          }),
      ]
      for (const list of lists) {
        const walked = await findIn(list, session)
        if (walked === 'absent') continue
        return 'found' in walked ? { ok: summaryOf(walked.found) } : walked
      }
      return { failure: { kind: 'not-found' } }
    },
    async read({ session, cursor, direction, pageBytes, inherited, after, at, segment }) {
      const history = ports.history()
      if (history === undefined) return absent('the session history')
      if (!(await admitted())) return { failure: { kind: 'denied' } }
      const target = { ...access, session: session as SessionId }
      const begin = (from: string | null, way: 'forward' | 'backward', bytes: number) =>
        history.begin({
          ...target,
          kinds: LOCAL_HISTORY_KINDS,
          from: from as EntryId | null,
          direction: way,
          pageBytes: bytes,
          ...(inherited === true ? { inherited: true as const } : {}),
          ...(segment === undefined ? {} : { segment }),
        })
      const page =
        cursor !== null
          ? await history.next({ ...target, cursor })
          : at !== undefined
            ? await readAround(begin, at, pageBytes)
            : await begin(after ?? null, direction, pageBytes)
      const start = at === undefined ? (after === undefined ? null : 'after') : 'at'
      if ('failure' in page) return { failure: namedAs(failureOf(page.failure), start) }
      const { next, exhausted, from } = page.ok
      const segments = segmentsOf(page.ok)
      const entries = page.ok.entries.map((entry, at) => ({
        position: entry.id,
        kind: entry.kind,
        payload: JSON.parse(writeJsonText(entry.payload)) as unknown,
        ...(from === undefined ? { segment: segments[at]! } : {}),
      }))
      return { ok: { entries, next, exhausted, ...(from === undefined ? {} : { from }) } }
    },
    async search(input) {
      const search = ports.search()
      if (search === undefined) return absent('the history search')
      if (!(await admitted())) return { failure: { kind: 'denied' } }
      const workspace = await workspaceNamed(ports.instances(), access, input.workspace)
      if ('failure' in workspace) return workspace
      const query: SearchQuery = {
        scope:
          input.sessions === null
            ? { kind: 'tenant' }
            : {
                kind: 'sessions',
                sessions: input.sessions as readonly SessionId[],
                ...(input.segment === null ? {} : { segment: input.segment }),
              },
        archived: input.archived,
        from: millisOf(input.from),
        to: millisOf(input.to),
        kinds: input.kinds as SearchQuery['kinds'],
        parts: input.parts as SearchQuery['parts'],
        workspace: workspace.ok,
        modelReadable: 'only',
        content: input.content,
      }
      const found = await search.search({
        ...access,
        query,
        cursor: input.cursor,
        pageSize: input.limit,
      })
      if ('failure' in found) return { failure: failureOf(found.failure) }
      const { hits, next, complete, incomplete, nowhere, unplaced } = found.ok
      const everywhere = input.content.kind === 'closest' && input.sessions === null
      const languages = everywhere ? await search.languages(access) : null
      return {
        ok: {
          hits: hits.map(({ snippet, ...hit }) => ({
            ...hit,
            at: isoOf(hit.at),
            text: textOf(snippet),
          })),
          next,
          complete,
          incomplete: incomplete?.reason ?? null,
          nowhere,
          languages: languages ?? [],
          unplaced,
        },
      }
    },
  }
}

/** Attaches the session reads, read per call through the reader caller class. */
export function bindReleaseSessions(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  const sessions = createBoundSessions(parent, {
    verifier: () => toolRuntimeHolder(ctx).verifier(),
    directory: () => reader.get(sessionKey, false)?.directory,
    history: () => reader.get(sessionKey, false)?.history,
    search: () => ctx.get(sessionSearchKey, false) as HistorySearch<unknown> | undefined,
    instances: () => ctx.get(workspaceInstancesKey, false),
  })
  return attachSessions(scope, sessions)
}
