import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type { HistorySearch, SearchQuery } from '@omne-harness/session-search'
import { encodeInstant, parseInstant, type Instant } from '@omne-harness/utc-instant'
import type { SearchRereading, SearchRewording } from './ports.ts'
import { readCall, UNAVAILABLE, type Answer, type Body, type Refusal } from './answers.ts'

export type SearchPorts = Readonly<{
  principalFor(
    login: LoginIdentity,
    tenant: TenantId,
  ): Promise<Readonly<{ principal: Principal }> | Refusal>
  searching(): HistorySearch<Principal> | undefined
  rewording(): SearchRewording | undefined
  rereading(): SearchRereading | undefined
}>

const DEFAULT_PAGE = 20

// The search counts commit times in milliseconds; the protocol carries instants.
const millisOf = (instant: Instant | null | undefined): number | null =>
  instant == null ? null : Date.parse(encodeInstant(instant))

function instantOf(millis: number | null): Instant | null | undefined {
  if (millis === null) return null
  const date = new Date(millis)
  if (Number.isNaN(date.getTime())) return undefined
  const parsed = parseInstant(date.toISOString())
  return parsed.ok ? parsed.value : undefined
}

/** Null: the closest are looked for by words, in whatever case. */
function contentOf(body: Body<'search-history'>): SearchQuery['content'] | null {
  const { content, closest, elsewhere = [], said = [] } = body
  if (closest !== true) return elsewhere.length + said.length === 0 ? content : null
  const plain = content.kind === 'literals' && !content.caseSensitive
  if (!plain) return null
  return {
    kind: 'closest',
    text: content.all.join(' '),
    ...(elsewhere.length === 0 ? {} : { elsewhere: elsewhere.join(' ') }),
    ...(said.length === 0 ? {} : { said }),
  }
}

function queryOf(body: Body<'search-history'>, content: SearchQuery['content']): SearchQuery {
  const sessions = body.sessions ?? null
  return {
    scope:
      sessions === null
        ? { kind: 'tenant' }
        : {
            kind: 'sessions',
            sessions: sessions as readonly string[] as readonly SessionId[],
            ...(body.segment === undefined ? {} : { segment: body.segment }),
          },
    archived: body.archived ?? 'all',
    workspace: body.workspace ?? null,
    from: millisOf(body.from),
    to: millisOf(body.to),
    kinds: body.kinds ?? [],
    parts: body.parts ?? [],
    // What the model can read is what a search is for unless it says otherwise.
    modelReadable: body.modelReadable ?? 'only',
    content,
  }
}

type Searched = Awaited<ReturnType<NonNullable<ReturnType<SearchPorts['searching']>>['search']>>
type Failed = Extract<Searched, { failure: unknown }>['failure']

function refusalOf(failure: Failed): Answer<'search-history'> {
  if (failure.kind === 'unavailable') return UNAVAILABLE
  if (failure.kind === 'invalid') {
    const field = failure.field === 'pageSize' ? 'limit' : failure.field
    return { outcome: 'invalid', body: { field, reason: failure.reason } }
  }
  return failure.kind === 'limited' ? { outcome: 'limited', body: {} } : { outcome: 'denied' }
}

type Hits = Extract<Searched, { ok: unknown }>['ok']['hits']
type Reread = NonNullable<
  Extract<Answer<'search-history'>, { outcome: 'succeeded' }>['body']['reread']
>

/** The first hits in the order of a model that read them, where the person turned that on and asks for it here; they are never fewer for it. */
async function rereadHits(
  ports: SearchPorts,
  access: Readonly<{ principal: Principal; tenant: TenantId }>,
  { reread: wanted = false }: Body<'search-history'>,
  content: SearchQuery['content'],
  hits: Hits,
): Promise<Readonly<{ hits: Hits; reread: Reread | null }>> {
  const rereading = ports.rereading()
  if (rereading === undefined || content.kind !== 'closest' || hits.length < 2)
    return { hits, reread: null }
  const reads = await rereading.reads(access.tenant).catch(() => 0)
  if (reads === 0) return { hits, reread: null }
  if (!wanted) return { hits, reread: 'offered' }
  const first = hits.slice(0, reads)
  const passages = first.map(({ snippet }) => snippet)
  const order = await rereading
    .reread({ ...access, text: content.text, passages })
    .catch(() => null)
  if (order === null) return { hits, reread: 'failed' }
  return { hits: [...order.map(at => first[at]!), ...hits.slice(reads)], reread: 'done' }
}

export async function searchHistory(
  ports: SearchPorts,
  login: LoginIdentity,
  body: Body<'search-history'>,
): Promise<Answer<'search-history'>> {
  const issued = await ports.principalFor(login, body.tenant)
  if ('outcome' in issued) return issued
  const search = ports.searching()
  if (search === undefined) return UNAVAILABLE
  const content = contentOf(body)
  if (content === null)
    return { outcome: 'invalid', body: { field: 'query', reason: 'closest-not-by-words' } }
  const { principal } = issued
  const access = { principal, tenant: body.tenant }
  const query = queryOf(body, content)
  const asked = { ...access, query, cursor: body.cursor }
  const result = await readCall(() =>
    search.search({ ...asked, pageSize: body.limit ?? DEFAULT_PAGE }),
  )
  if (result === 'basis-unavailable') return UNAVAILABLE
  if ('failure' in result) return refusalOf(result.failure)
  const { hits: found, reread } = await rereadHits(ports, access, body, content, result.ok.hits)
  const hits = []
  for (const hit of found) {
    const at = instantOf(hit.at)
    // A time the protocol cannot carry is a fault of the store, not an empty answer.
    if (at === undefined) return UNAVAILABLE
    hits.push({ ...hit, at })
  }
  const { next, complete, incomplete, nowhere, unplaced, meaning } = result.ok
  const left = {
    ...(nowhere.length === 0 ? {} : { nowhere }),
    ...(unplaced === 0 ? {} : { unplaced }),
    ...(meaning === undefined ? {} : { meaning }),
    ...(reread === null ? {} : { reread }),
  }
  return { outcome: 'succeeded', body: { hits, next, complete, incomplete, ...left } }
}

/** What stands for what is looked for in the languages the sessions are titled in; where those cannot be told, in English. */
export async function rewordSearch(
  ports: SearchPorts,
  login: LoginIdentity,
  body: Body<'reword-search'>,
): Promise<Answer<'reword-search'>> {
  const issued = await ports.principalFor(login, body.tenant)
  if ('outcome' in issued) return issued
  const rewording = ports.rewording()
  if (rewording === undefined) return { outcome: 'succeeded', body: { words: [] } }
  const asking = { principal: issued.principal, tenant: body.tenant }
  const told = await readCall(async () => (await ports.searching()?.languages(asking)) ?? [])
  const languages = told === 'basis-unavailable' ? [] : told
  const reworded = await readCall(() => rewording.reword({ ...asking, text: body.text, languages }))
  return reworded === 'basis-unavailable' || reworded === null
    ? UNAVAILABLE
    : { outcome: 'succeeded', body: { words: reworded.words, said: reworded.said } }
}
