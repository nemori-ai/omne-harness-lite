import {
  icsRevisedAt,
  lanceliaoEvidenceBundleSchema,
  lastDayEndedInWashington,
} from '@omne-harness/calendar'
import { instantSchema, localDateSchema, type Instant } from '@omne-harness/calendar-contract'
import { z } from 'zod'
import {
  bundleResponses,
  decodeJson,
  digest,
  encode,
  responseMarker,
  utf8,
  type KnowledgeBasis,
  type SourceHttp,
} from './http.ts'
import type { CalendarSourceAdapterOptions } from './types.ts'

export const calendarSourceUrls = Object.freeze({
  cabinetOffice: 'https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv',
  opm: 'https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/holidays.ics',
  federalRegister: 'https://www.federalregister.gov/api/v1/documents.json',
})
type Repository = Readonly<{ name: string; branch: string; path: string }>
const lanceliaoRepository: Repository = {
  name: 'lanceliao/china-holiday-calender',
  branch: 'master',
  path: 'holidayAPI.json',
}
const cgRepository: Repository = { name: 'cg-zhou/holiday-calendar', branch: 'main', path: 'data' }
const commitsSchema = z.tuple([
  z.object({
    sha: z.string().regex(/^[0-9a-f]{40}$/),
    commit: z.object({ committer: z.object({ date: z.iso.datetime() }) }),
  }),
])
/** The files of a repository as they stand at the last commit that touched its path, dated by that commit. */
async function atLastCommit(http: SourceHttp, { name, branch, path }: Repository) {
  const asked = new URLSearchParams({ path, sha: branch, per_page: '1' })
  const answer = await http.ask(`https://api.github.com/repos/${name}/commits?${asked}`)
  const [{ sha, commit }] = commitsSchema.parse(decodeJson(answer.content))
  const knowledge = {
    knowledgeAsOf: instantSchema.parse(new Date(commit.committer.date).toISOString()),
    reference: `https://github.com/${name}/commit/${sha}`,
  }
  return {
    commit: knowledge.reference,
    basis: () => knowledge,
    url: (file: string) => `https://raw.githubusercontent.com/${name}/${sha}/${file}`,
  }
}
export const revisedEvents: KnowledgeBasis = response => {
  const knowledgeAsOf = icsRevisedAt(utf8(response.content))
  return { knowledgeAsOf, reference: `${response.url}#dtstamp=${knowledgeAsOf}` }
}
export interface SourcePayload {
  readonly content: Uint8Array
  readonly mediaType: string
  readonly authorityRef: string
  readonly marker: string
  readonly authorityCoverageEnd: ReturnType<typeof localDateSchema.parse> | null
}
export const cgIndexSchema = z.object({
  regions: z.array(
    z.object({
      name: z.string(),
      startYear: z.number().int().min(1).max(9998),
      endYear: z.number().int().min(1).max(9998),
    }),
  ),
})
export function cgRange(content: Uint8Array) {
  const regions = cgIndexSchema
    .parse(decodeJson(content))
    .regions.filter(region => region.name === 'CN')
  const range = regions.at(0)
  if (regions.length !== 1 || !range || range.startYear > range.endYear)
    throw new Error('Index must declare one valid CN range')
  return range
}
export async function acquireCg(http: SourceHttp, horizonOnly: boolean): Promise<SourcePayload> {
  const repository = await atLastCommit(http, cgRepository)
  const index = await http.read(repository.url('data/index.json'), repository.basis)
  const range = cgRange(index.content)
  const authorityCoverageEnd = localDateSchema.parse(`${range.endYear}-12-31`)
  if (horizonOnly)
    return {
      content: index.content,
      mediaType: 'application/json',
      authorityRef: repository.commit,
      marker: `endYear:${range.endYear}`,
      authorityCoverageEnd,
    }
  if (range.endYear - range.startYear + 1 > http.limits.maxYears)
    throw new Error('CN index year limit exceeded')
  const years: Record<string, string> = {}
  for (let year = range.startYear; year <= range.endYear; year++) {
    const file = `data/CN/${year}.json`
    const response = await http.read(repository.url(file), repository.basis)
    const text = utf8(response.content)
    z.object({
      year: z.literal(year),
      region: z.literal('CN'),
      dates: z.array(z.unknown()).nonempty(),
    }).parse(decodeJson(response.content))
    years[file] = text
  }
  return {
    content: encode({
      format: 'cg_zhou_year_bundle/v1',
      index: utf8(index.content),
      years,
      responses: bundleResponses(http.responses),
    }),
    mediaType: 'application/json',
    authorityRef: repository.commit,
    marker: responseMarker(http.responses),
    authorityCoverageEnd,
  }
}
const frDocument = z.object({
  document_number: z.string().min(1),
  title: z.string().min(1),
  publication_date: localDateSchema,
  signing_date: localDateSchema.nullish(),
  executive_order_number: z.union([z.string(), z.number()]).nullish(),
  raw_text_url: z.url().nullish(),
})
const frPage = z.object({
  results: z.array(frDocument),
  count: z.int().nonnegative(),
  total_pages: z.int().positive(),
  next_page_url: z.url().nullable().optional(),
})
const frFields = [
  'document_number',
  'title',
  'publication_date',
  'signing_date',
  'raw_text_url',
  'executive_order_number',
]
/** A scan bounded on both sides: once complete, it says what was published up to the end of its last day. */
function federalRegisterScan(options: CalendarSourceAdapterOptions, acquiredAt: Instant) {
  if (!options.usWindow) throw new Error('US publication window is not configured')
  const floor = localDateSchema.parse(options.usWindow.federalRegisterScanFloor)
  const start = localDateSchema.parse(options.usWindow.start)
  if (floor > start) throw new Error('Federal Register scan floor excludes the publication window')
  const { day: through, endedAt } = lastDayEndedInWashington(acquiredAt)
  if (through < floor) throw new Error('Federal Register cutoff precedes its scan floor')
  const url = new URL(calendarSourceUrls.federalRegister)
  url.searchParams.set('conditions[presidential_document_type][]', 'executive_order')
  url.searchParams.set('order', 'newest')
  url.searchParams.set('per_page', '1000')
  for (const field of frFields) url.searchParams.append('fields[]', field)
  url.searchParams.set('conditions[publication_date][gte]', floor)
  url.searchParams.set('conditions[publication_date][lte]', through)
  const knowledge = { knowledgeAsOf: endedAt, reference: `${url.href}#complete-through=${through}` }
  return { floor, through, url: url.href, basis: () => knowledge }
}
function checkFrPageUrl(value: string, initial: string): string {
  const url = new URL(value)
  const first = new URL(initial)
  if (url.origin !== first.origin || url.pathname !== first.pathname)
    throw new Error('Federal Register pagination left its list endpoint')
  for (const [key, expected] of first.searchParams) {
    if (!url.searchParams.getAll(key).includes(expected))
      throw new Error('Federal Register pagination changed its scan or fields')
  }
  return url.href
}
function verifyFrCompleteness(pages: readonly z.infer<typeof frPage>[]): void {
  const count = pages.reduce((sum, page) => sum + page.results.length, 0)
  for (const page of pages) {
    if (page.count !== count)
      throw new Error('Federal Register result count is incomplete or changed during pagination')
    if (page.total_pages !== pages.length)
      throw new Error('Federal Register page count is incomplete or changed during pagination')
  }
}
async function collectFrBodies(
  http: SourceHttp,
  basis: KnowledgeBasis,
  documents: readonly z.infer<typeof frDocument>[],
  collected: { seen: Set<string>; bodies: Record<string, string>; hits: number },
): Promise<void> {
  for (const document of documents) {
    if (collected.seen.has(document.document_number))
      throw new Error('Duplicate Federal Register document')
    collected.seen.add(document.document_number)
    if (!/Clos(ing|ure) of Executive Departments/i.test(document.title)) continue
    if (++collected.hits > http.limits.maxBodies)
      throw new Error('Federal Register body count limit exceeded')
    if (!document.raw_text_url || !document.executive_order_number)
      throw new Error('Federal Register closing lacks body URL or executive order number')
    const body = await http.read(document.raw_text_url, basis)
    const text = utf8(body.content)
    if (!text.includes(`[FR Doc No: ${document.document_number}]`))
      throw new Error('Federal Register raw text does not name its document')
    collected.bodies[document.document_number] = text
  }
}
export async function acquireFederalRegister(
  http: SourceHttp,
  options: CalendarSourceAdapterOptions,
  acquiredAt: Instant,
): Promise<SourcePayload> {
  const { floor, through, url: initial, basis } = federalRegisterScan(options, acquiredAt)
  let next: string | null = initial
  const raw: unknown[] = []
  const pages: z.infer<typeof frPage>[] = []
  const bodies: Record<string, string> = {}
  const seen = new Set<string>()
  const collected = { seen, bodies, hits: 0 }
  while (next) {
    if (pages.length >= http.limits.maxPages)
      throw new Error('Federal Register page limit exceeded')
    const response = await http.read(checkFrPageUrl(next, initial), basis)
    const answered = decodeJson(response.content)
    const page = frPage.parse(answered)
    if (page.results.some(({ publication_date: day }) => day < floor || day > through))
      throw new Error('Federal Register result is outside its declared publication scan')
    raw.push(answered)
    pages.push(page)
    await collectFrBodies(http, basis, page.results, collected)
    next = page.next_page_url ?? null
  }
  if (!seen.size) throw new Error('Federal Register aggregate list is empty')
  verifyFrCompleteness(pages)
  return {
    content: encode({
      kind: 'federal_register_eo_bundle',
      schema_version: 1,
      pages: raw,
      bodies,
      window: { ...options.usWindow, federalRegisterScanThrough: through },
      responses: bundleResponses(http.responses),
    }),
    mediaType: 'application/json',
    authorityRef: initial,
    // The list repeats how far it was scanned, which moves every day; the orders themselves are what may change.
    marker: digest(encode([pages.map(page => page.results), bodies])),
    authorityCoverageEnd: null,
  }
}
function validateSingleResponse(
  response: Awaited<ReturnType<SourceHttp['read']>>,
  kind: 'json' | 'csv' | 'ics',
  mediaType: string,
): void {
  if (kind === 'ics') {
    const text = utf8(response.content).trim()
    if (
      mediaType !== 'text/calendar' ||
      !text.startsWith('BEGIN:VCALENDAR') ||
      !text.endsWith('END:VCALENDAR') ||
      !text.includes('BEGIN:VEVENT')
    )
      throw new Error('OPM response is not a complete text/calendar document')
  } else if (kind === 'json') {
    z.record(z.string(), z.unknown()).parse(decodeJson(response.content))
  } else if (mediaType !== 'text/csv' || response.content[0] === 60) {
    throw new Error('Cabinet Office response is not CSV')
  }
}
export async function acquireSingle(
  http: SourceHttp,
  input: {
    url: string
    kind: 'json' | 'csv' | 'ics'
    basis: KnowledgeBasis
    userAgent?: string
  },
): Promise<SourcePayload> {
  const response = await http.read(
    input.url,
    input.basis,
    'GET',
    input.userAgent ? { 'user-agent': input.userAgent } : {},
  )
  const mediaType = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase() ?? ''
  validateSingleResponse(response, input.kind, mediaType)
  return {
    content: response.content,
    mediaType: input.kind === 'json' ? 'application/json' : mediaType,
    authorityRef: input.url,
    marker: responseMarker(http.responses),
    authorityCoverageEnd: null,
  }
}

export async function acquireLanceliao(
  http: SourceHttp,
  options: CalendarSourceAdapterOptions,
): Promise<SourcePayload> {
  const repository = await atLastCommit(http, lanceliaoRepository)
  const { path } = lanceliaoRepository
  const primary = await acquireSingle(http, {
    url: repository.url(path),
    kind: 'json',
    basis: repository.basis,
  })
  const material = { ...primary, authorityRef: repository.commit }
  if (!options.cnValidationEvidence) return material
  const bundle = lanceliaoEvidenceBundleSchema.parse({
    format: 'lanceliao_evidence_bundle/v1',
    primary: utf8(primary.content),
    supplement: options.cnValidationEvidence,
  })
  const content = encode(bundle)
  return { ...material, content, marker: digest(content) }
}
