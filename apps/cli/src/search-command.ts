import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import { sessionProtocol, type SessionProtocol } from '@omne-harness/session-protocol'
import type { BodyOf } from '@omne-harness/sdk/core'
import type { CliOutput, CommandEnvironment, ExitCode } from './cli-types.ts'
import {
  instantOption,
  loadLogin,
  missingOption,
  serverOption,
  tenantOption,
  unrecognized,
  usageError,
  type Option,
} from './command-support.ts'
import type { CallResult, Link } from './link.ts'
import { readOptions } from './options.ts'
import { exitCodeOf } from './report.ts'

const name = 'search'
const maxPages = 1000

type Body = BodyOf<SessionProtocol['operations']['search-history']>
type Query = Omit<Body, 'tenant' | 'cursor'>
type Kind = NonNullable<Body['kinds']>[number]
type Part = NonNullable<Body['parts']>[number]

const KINDS: Readonly<Record<string, Kind>> = {
  user: 'message.user',
  assistant: 'message.assistant',
  tool: 'message.tool',
  reminder: 'message.system_reminder',
  internal: 'message.tool_internal',
  compaction: 'message.compaction',
}
const PARTS: readonly string[] = ['words', 'thinking', 'call'] satisfies readonly Part[]
const ARCHIVED = { all: 'all', only: 'archived', none: 'unarchived' } as const

const listOf = (given: string | undefined): readonly string[] | undefined =>
  given === undefined ? undefined : given.split(',').map(item => item.trim())

// Exactly one of the four says what to look for: what comes closest to a text of one's own words,
// (with the words for it in other languages), one literal as given, several words that must all be there, or one pattern.
function contentOf(values: Option): Pick<Body, 'content' | 'closest' | 'elsewhere'> | undefined {
  const caseSensitive = values.has('--case-sensitive')
  const [text, exact, words, pattern] = ['--text', '--exact', '--words', '--regex'].map(option =>
    values.get(option),
  )
  if ([text, exact, words, pattern].filter(given => given !== undefined).length !== 1)
    return undefined
  const elsewhere = values.get('--elsewhere')
  if (elsewhere !== undefined && (text === undefined || elsewhere.trim() === '')) return undefined
  if (pattern !== undefined) return { content: { kind: 'regex', pattern, caseSensitive } }
  if (text !== undefined) {
    // The closest are one page, in whatever case.
    if (caseSensitive || values.has('--cursor') || text.trim() === '') return undefined
    const content = { kind: 'literals', all: [text], caseSensitive } as const
    return {
      content,
      closest: true,
      ...(elsewhere === undefined ? {} : { elsewhere: [elsewhere] }),
    }
  }
  const all =
    exact !== undefined ? [exact] : (words ?? '').split(/\s+/u).filter(word => word !== '')
  return all.length === 0 ? undefined : { content: { kind: 'literals', all, caseSensitive } }
}

type Lists = Readonly<{
  kinds: readonly string[] | undefined
  parts: readonly string[] | undefined
  sessions: readonly string[] | undefined
}>

function refused(
  { kinds, parts, sessions }: Lists,
  archived: string,
  limit: string | undefined,
): boolean {
  return (
    kinds?.some(kind => !Object.hasOwn(KINDS, kind)) === true ||
    parts?.some(part => !PARTS.includes(part)) === true ||
    sessions?.some(session => session === '') === true ||
    !Object.hasOwn(ARCHIVED, archived) ||
    (limit !== undefined && !/^[1-9][0-9]*$/.test(limit))
  )
}

type Stated<T> = { [K in keyof T]?: Exclude<T[K], undefined> }
const stated = <T extends object>(given: T): Stated<T> =>
  Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) as Stated<T>

function queryOf(values: Option): Query | undefined {
  const content = contentOf(values)
  const from = instantOption(values, '--since')
  const to = instantOption(values, '--before')
  const kinds = listOf(values.get('--kinds'))
  const parts = listOf(values.get('--parts'))
  const workspace = values.get('--workspace')
  const sessions = listOf(values.get('--sessions'))
  const archived = values.get('--archived') ?? 'all'
  const limit = values.get('--limit')
  if (content === undefined || from === undefined || to === undefined) return undefined
  if (refused({ kinds, parts, sessions }, archived, limit) || workspace === '') return undefined
  return {
    ...content,
    from,
    to,
    archived: ARCHIVED[archived as keyof typeof ARCHIVED],
    modelReadable: values.has('--any-visibility') ? 'any' : 'only',
    ...stated({
      kinds: kinds?.map(kind => KINDS[kind]!),
      parts: parts as readonly Part[] | undefined,
      workspace,
      sessions,
      limit: limit === undefined ? undefined : Number(limit),
    }),
  }
}

type Hit = Readonly<{
  session: string
  position: string
  kind: string
  part?: string
  at: string | null
  snippet: Readonly<{
    before: string
    match: string
    after: string
    rest?: readonly Readonly<{ match: string; after: string }>[]
  }>
  title?: string | null
}>
type Incomplete = Readonly<{
  reason: string
  behind: number
  progress: Readonly<{ indexed: number; total: number }> | null
}>
type Page = Readonly<{
  hits: readonly Hit[]
  next: string | null
  complete: boolean
  incomplete: Incomplete | null
  nowhere?: readonly string[]
  unplaced?: number
}>

const oneLine = (text: string): string => text.replace(/\s+/gu, ' ')

/** One hit on one line: when, where, in what, who, and the words around the matches. */
export function renderHit(hit: Hit): string {
  const { before, match, after, rest = [] } = hit.snippet
  const said = hit.kind.replace(/^message\./u, '')
  const kind = hit.part === undefined || hit.part === 'words' ? said : `${said} ${hit.part}`
  const where = `${hit.session}#${hit.position}`
  const title = hit.title == null ? '' : `“${oneLine(hit.title)}”  `
  const text = [{ match, after }, ...rest]
    .map(piece => `[${oneLine(piece.match)}]${oneLine(piece.after)}`)
    .join('')
  return `${hit.at ?? '-'}  ${where}  ${title}${kind}  ${oneLine(before)}${text}\n`
}

const REASONS: Readonly<Record<string, string>> = {
  budget: 'the search reached its budget',
  'tail-budget': 'the newest part of the logs was not read through',
  rebuilding: 'the index is being built',
}

/** What a page did not look at, in words: never left for the reader to infer from an empty page. */
export function renderIncomplete(incomplete: Incomplete): string {
  const parts = [REASONS[incomplete.reason] ?? incomplete.reason]
  if (incomplete.behind > 0) parts.push(`${String(incomplete.behind)} sessions not read through`)
  if (incomplete.progress !== null)
    parts.push(
      `index ${String(incomplete.progress.indexed)} of ${String(incomplete.progress.total)}`,
    )
  return parts.join('; ')
}

type Reading = Readonly<{
  hits: readonly Hit[]
  last: Page | null
  stopped: CallResult | null
  pages: number
}>

async function read(
  link: Link,
  asked: Readonly<{ tenant: TenantId; query: Query; cursor: string | null; all: boolean }>,
  ids: Readonly<{ first: string; newId: () => string }>,
): Promise<Reading | undefined> {
  const hits: Hit[] = []
  let cursor = asked.cursor
  let last: Page | null = null
  for (let page = 1; page <= maxPages; page += 1) {
    const body = { ...asked.query, tenant: asked.tenant, cursor }
    const messageId = page === 1 ? ids.first : ids.newId()
    const result = await link.call(sessionProtocol, 'search-history', body, messageId)
    if (result.kind === 'rejected') return undefined
    if (result.kind !== 'response' || result.outcome !== 'succeeded')
      return { hits, last, stopped: result, pages: page }
    last = result.body as unknown as Page
    hits.push(...last.hits)
    if (!asked.all || last.next === null || last.next === cursor)
      return { hits, last, stopped: null, pages: page }
    cursor = last.next
  }
  return { hits, last, stopped: null, pages: maxPages }
}

function notesOf({ incomplete, nowhere, unplaced, next }: Page): readonly string[] {
  const notes: string[] = []
  if (incomplete !== null) notes.push(`not through: ${renderIncomplete(incomplete)}`)
  if (nowhere !== undefined) notes.push(`in no message: ${nowhere.join(' ')}`)
  if (unplaced !== undefined)
    notes.push(`${String(unplaced)} sessions not searched: their workspace is not known`)
  if (next !== null) notes.push(`more with --cursor ${next}`)
  return notes
}

function statusOf(reading: Reading, output: CliOutput): ExitCode {
  const { last, stopped } = reading
  if (stopped !== null) {
    const body = stopped.kind === 'response' ? stopped.body : undefined
    const detail =
      stopped.kind === 'response'
        ? `answered ${stopped.outcome}${body === undefined ? '' : ` ${JSON.stringify(body)}`}`
        : stopped.kind
    output.stderr(`omne ${name}: page ${String(reading.pages)} was ${detail}\n`)
    return exitCodeOf(stopped)
  }
  for (const note of last === null ? [] : notesOf(last)) output.stderr(`omne ${name}: ${note}\n`)
  return 0
}

const OPTIONS = {
  accepted: [
    '--text',
    '--elsewhere',
    '--exact',
    '--words',
    '--regex',
    '--sessions',
    '--archived',
    '--kinds',
    '--parts',
    '--workspace',
    '--since',
    '--before',
    '--limit',
    '--cursor',
    '--tenant',
    serverOption,
  ],
  required: [],
  switches: ['--case-sensitive', '--any-visibility', '--all', '--json'],
}

const answeredOf = (stopped: Reading['stopped']): string | null => {
  if (stopped === null) return 'succeeded'
  return stopped.kind === 'response' ? stopped.outcome : null
}

// What goes to standard output: the hits as lines, or the whole answer as one JSON line.
function shownOf(reading: Reading, json: boolean, request: unknown): string {
  const { hits, last, stopped } = reading
  if (!json) return hits.map(renderHit).join('')
  const through = stopped === null && last?.complete === true
  const body = {
    hits,
    next: last?.next ?? null,
    complete: through,
    incomplete: last?.incomplete ?? null,
    nowhere: last?.nowhere,
    unplaced: last?.unplaced,
  }
  const answered = answeredOf(stopped)
  const said =
    answered === null
      ? { result: stopped?.kind, body, request }
      : { result: 'response', outcome: answered, body, request }
  return `${JSON.stringify(said)}\n`
}

export async function runSearch(
  args: readonly string[],
  output: CliOutput,
  environment: CommandEnvironment,
): Promise<ExitCode> {
  const options = readOptions(args, OPTIONS)
  if (options.kind === 'unrecognized') return usageError(output, unrecognized(name))
  if (options.kind === 'missing') return usageError(output, missingOption(name, options.option))
  const { values } = options
  const given = tenantOption(values)
  const query = queryOf(values)
  if (given === null || query === undefined) return usageError(output, unrecognized(name))

  const loaded = loadLogin(values, output, environment)
  if (loaded.kind === 'exit') return loaded.code
  const tenant = given ?? loaded.tenant
  const { newId } = environment.services
  const first = newId()
  const asked = { tenant, query, cursor: values.get('--cursor') ?? null, all: values.has('--all') }
  const reading = await read(loaded.link, asked, { first, newId })
  if (reading === undefined) return usageError(output, unrecognized(name))

  const request = { messageId: first, tenant: encodeTenantText(tenant) }
  try {
    output.stdout(shownOf(reading, values.has('--json'), request))
  } catch {
    output.stderr(`omne ${name}: cannot write standard output\n`)
    return 1
  }
  const code = statusOf(reading, output)
  if (code === 5) output.stderr(`omne ${name}: result uncertain\n`)
  return code
}
