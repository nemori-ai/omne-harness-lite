import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type { HistorySearch, SearchQuery } from '@omne-harness/session-search'
import { encodeInstant, parseInstant, type Instant } from '@omne-harness/utc-instant'
import type { SearchRewording } from './ports.ts'
import { readCall, UNAVAILABLE, type Answer, type Body, type Refusal } from './answers.ts'

export type SearchPorts = Readonly<{
  principalFor(
    login: LoginIdentity,
    tenant: TenantId,
  ): Promise<Readonly<{ principal: Principal }> | Refusal>
  searching(): HistorySearch<Principal> | undefined
  rewording(): SearchRewording | undefined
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
  const query = queryOf(body, content)
  const asked = { principal, tenant: body.tenant, query, cursor: body.cursor }
  const result = await readCall(() =>
    search.search({ ...asked, pageSize: body.limit ?? DEFAULT_PAGE }),
  )
  if (result === 'basis-unavailable') return UNAVAILABLE
  if ('failure' in result) return refusalOf(result.failure)
  const hits = []
  for (const hit of result.ok.hits) {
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
