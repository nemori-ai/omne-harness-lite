import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { expect, it } from 'vitest'
import { computeUsFederalCalendar, parseFederalRegisterClosures } from '@omne-harness/calendar'
import { instantSchema } from '@omne-harness/calendar-contract'
import { acquiredAt, knowledgeAsOf, sendUndated, server, source, usWindow } from './fixtures.ts'

const hit = {
  document_number: '2025-001',
  title: 'Half-Day Closing of Executive Departments',
  executive_order_number: '14001',
  publication_date: '2025-12-20',
  signing_date: '2025-12-19',
  raw_text_url: 'https://www.federalregister.gov/body/2025-001',
}
const bodyOf = (document: string) => `[FR Doc No: ${document}] Executive departments are`
type Totals = Readonly<{
  count?: number | undefined
  total_pages?: number | undefined
  next?: string
}>
/** One page of the list as the API gives it: with its totals, and with no date of its own. */
function sendPage(response: ServerResponse, results: readonly unknown[], totals: Totals = {}) {
  const { next = null, ...stated } = totals
  sendUndated(
    response,
    JSON.stringify({
      count: results.length,
      total_pages: 1,
      ...stated,
      results,
      next_page_url: next,
    }),
  )
}
const other = {
  document_number: '2025-002',
  title: 'Other executive order',
  publication_date: '2025-12-21',
  signing_date: '2025-12-20',
}
it.each(['duplicate', 'body budget'] as const)(
  'keeps FR %s checks across page boundaries',
  async failure => {
    let bodyRequests = 0
    const origin = await server((request, response) => {
      const url = new URL(request.url ?? '/', 'https://www.federalregister.gov')
      if (url.pathname.startsWith('/body/')) {
        bodyRequests++
        response.writeHead(200)
        response.end(`${bodyOf(hit.document_number)} closed on December 24, 2025.`)
        return
      }
      if (url.searchParams.has('page')) {
        sendPage(
          response,
          [{ ...hit, document_number: failure === 'duplicate' ? hit.document_number : '2025-003' }],
          { count: 2, total_pages: 2 },
        )
      } else {
        url.searchParams.set('page', '2')
        sendPage(response, [hit], { count: 2, total_pages: 2, next: url.href })
      }
    })
    const result = await source('federal-register-eo-feed', {
      usWindow,
      limits: { maxBodies: 1 },
      testEndpoints: { origins: { 'https://www.federalregister.gov': origin } },
    }).acquire({ acquiredAt })
    expect(result).toEqual({
      kind: 'unavailable',
      reason:
        failure === 'duplicate'
          ? 'Duplicate Federal Register document'
          : 'Federal Register body count limit exceeded',
    })
    expect(bodyRequests).toBe(1)
  },
)
it('requests explicit FR fields and scan floor, fetches only hits, and preserves half-day text', async () => {
  const requested: string[] = []
  const queries: URLSearchParams[] = []
  const body = `${bodyOf(hit.document_number)} closed for the last half of December 24, 2025.`
  const origin = await server((request, response) => {
    const url = new URL(request.url ?? '/', 'https://www.federalregister.gov')
    requested.push(url.pathname)
    if (url.pathname.startsWith('/body/')) {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end(body)
      return
    }
    queries.push(url.searchParams)
    if (url.searchParams.get('page') === '2')
      sendPage(response, [other], { count: 2, total_pages: 2 })
    else {
      url.searchParams.set('page', '2')
      sendPage(response, [hit], { count: 2, total_pages: 2, next: url.href })
    }
  })
  const adapter = source('federal-register-eo-feed', {
    usWindow,
    testEndpoints: { origins: { 'https://www.federalregister.gov': origin } },
  })
  const result = await adapter.acquire({ acquiredAt })
  expect(result.kind).toBe('acquired')
  if (result.kind !== 'acquired') return
  expect(requested.filter(path => path.startsWith('/body/'))).toEqual(['/body/2025-001'])
  for (const query of queries) {
    expect(query.getAll('fields[]')).toEqual([
      'document_number',
      'title',
      'publication_date',
      'signing_date',
      'raw_text_url',
      'executive_order_number',
    ])
    expect(query.get('conditions[publication_date][gte]')).toBe('2024-01-01')
    // Read on the evening of November 2 in Washington: November 1 is the last day that has ended there.
    expect(query.get('conditions[publication_date][lte]')).toBe('2026-11-01')
    expect(query.get('conditions[presidential_document_type][]')).toBe('executive_order')
  }
  expect(result.material.knowledgeAsOf).toBe('2026-11-02T04:59:59.999Z')
  expect(result.material.transportEvidence?.map(item => item.knowledgeBasis)).toEqual(
    Array(3).fill(expect.stringMatching(/#complete-through=2026-11-01$/)),
  )
  const bundle = JSON.parse(Buffer.from(result.material.content).toString())
  expect(bundle.responses).toHaveLength(3)
  expect(bundle.bodies['2025-001']).toBe(body)
  const parsed = parseFederalRegisterClosures({ ...result.material, reference: 'test:fr-bundle' })
  expect(parsed.kind).toBe('success')
  if (parsed.kind === 'success') expect(parsed.contribution.days[0]?.category).toBe('workingDay')
})
it.each([
  'page limit',
  'body limit',
  'bundle limit',
  'foreign body',
  'foreign next',
  'missing body',
  'page in the place of a body',
  'empty list',
])('rejects FR %s without claiming complete acquisition', async failure => {
  let bodies = 0
  const origin = await server((request, response) => {
    const url = new URL(request.url ?? '/', 'https://www.federalregister.gov')
    if (url.pathname.startsWith('/body/')) {
      bodies++
      if (failure === 'page in the place of a body') response.end('<html>blocked</html>')
      else sendUndated(response, bodyOf('2025-001') + 'x'.repeat(500))
      return
    }
    if (failure === 'page limit') {
      url.searchParams.set('page', '2')
      sendPage(response, [other], { next: url.href })
      return
    }
    if (failure === 'foreign next') {
      sendPage(response, [other], { next: 'https://evil.example/api/v1/documents.json' })
      return
    }
    if (failure === 'empty list') {
      sendPage(response, [])
      return
    }
    const documents =
      failure === 'body limit'
        ? [hit, { ...hit, document_number: '2025-003' }]
        : [
            {
              ...hit,
              raw_text_url:
                failure === 'foreign body'
                  ? 'http://127.0.0.1:1/secrets'
                  : failure === 'missing body'
                    ? undefined
                    : hit.raw_text_url,
            },
          ]
    sendPage(response, documents)
  })
  const adapter = source('federal-register-eo-feed', {
    usWindow,
    testEndpoints: { origins: { 'https://www.federalregister.gov': origin } },
    limits: {
      maxPages: 1,
      maxBodies: 1,
      ...(failure === 'bundle limit' ? { maxBundleBytes: 400 } : {}),
    },
  })
  const result = await adapter.acquire({ acquiredAt })
  expect(result.kind).toBe('unavailable')
  if (failure === 'foreign body') expect(bodies).toBe(0)
})
it('takes the list and the bodies as the Federal Register gave them', async () => {
  const recorded = (file: string) =>
    readFile(new URL(`../../data/seeds/evidence/${file}`, import.meta.url))
  const origin = await server(async (request, response) => {
    const document = request.url?.match(/(\d{4}-\d+)\.txt$/)?.[1]
    response.writeHead(200, { 'content-type': document ? 'text/plain' : 'application/json' })
    response.end(await recorded(document ? `fr-${document}.txt` : 'fr-bounded.json'))
  })
  const read = instantSchema.parse('2026-11-03T13:19:54.729Z')
  const result = await source('federal-register-eo-feed', {
    usWindow: { ...usWindow, federalRegisterScanFloor: '2025-01-01' },
    testEndpoints: { origins: { 'https://www.federalregister.gov': origin } },
  }).acquire({ acquiredAt: read })
  if (result.kind !== 'acquired') throw new Error(result.reason)
  expect(result.material.knowledgeAsOf).toBe('2026-11-03T04:59:59.999Z')
  const parsed = parseFederalRegisterClosures({ ...result.material, reference: 'test:recorded' })
  if (parsed.kind !== 'success') throw new Error(JSON.stringify(parsed))
  expect(parsed.contribution.days.map(day => day.date)).toEqual([
    '2025-01-09',
    '2025-12-24',
    '2025-12-26',
  ])
})
it('computes only the explicitly configured federal window with real rules knowledge', async () => {
  expect((await source('usc-6103-computed-rules').acquire({ acquiredAt })).kind).toBe('unavailable')
  const result = await source('usc-6103-computed-rules', { usWindow }).acquire({ acquiredAt })
  expect(result.kind).toBe('acquired')
  if (result.kind !== 'acquired') return
  expect(JSON.parse(Buffer.from(result.material.content).toString())).toEqual({
    start: usWindow.start,
    end: usWindow.end,
  })
  expect(result.material.knowledgeAsOf).toBe(knowledgeAsOf)
  const parsed = computeUsFederalCalendar({
    ...usWindow,
    acquiredAt,
    knowledgeAsOf,
    reference: usWindow.authorityRef,
  })
  expect(parsed.kind).toBe('success')
  if (parsed.kind === 'success')
    expect(parsed.contribution.days.some(day => day.date === '2025-03-31')).toBe(false)
})
it.each(['valid', 'unsupported', 'empty', 'hash', 'version', 'window'])(
  'consumes a fixed Vacanza artifact: %s',
  async shape => {
    const document = {
      country: 'JP',
      library_version: '0.99-fixture',
      window_start_year: 2026,
      window_end_year: 2027,
      supported_start_year: 1955,
      supported_end_year: shape === 'unsupported' ? 2026 : 2027,
      years: {
        '2026': { '2026-01-01': '元日' },
        '2027': shape === 'empty' ? {} : { '2027-01-01': '元日' },
      },
    }
    const content = Buffer.from(JSON.stringify(document))
    const adapter = source('vacanza-holidays-library', {
      vacanzaArtifact: {
        read: async () => content,
        sha256:
          shape === 'hash' ? '0'.repeat(64) : createHash('sha256').update(content).digest('hex'),
        libraryVersion: shape === 'version' ? 'wrong-version' : document.library_version,
        knowledgeAsOf,
        reference: 'fixture:vacanza/0.99-fixture',
        startYear: 2026,
        endYear: shape === 'window' ? 2028 : 2027,
      },
    })
    expect((await adapter.acquire({ acquiredAt })).kind).toBe(
      shape === 'valid' ? 'acquired' : 'unavailable',
    )
  },
)
it('refuses an absent Vacanza artifact', async () => {
  expect((await source('vacanza-holidays-library').acquire({ acquiredAt })).kind).toBe(
    'unavailable',
  )
})

it.each<[string, Totals & { publication_date?: string }, string]>([
  ['whole', {}, 'acquired'],
  ['without its count', { count: undefined }, 'unavailable'],
  ['without its pages', { total_pages: undefined }, 'unavailable'],
  ['with another count', { count: 2 }, 'unavailable'],
  ['with another number of pages', { total_pages: 2 }, 'unavailable'],
  ['past the last day that ended', { publication_date: '2026-11-02' }, 'unavailable'],
])(
  'a Federal Register scan %s, %j, is %s',
  async (_shape, { publication_date, ...totals }, kind) => {
    const origin = await server((_request, response) =>
      sendPage(response, [{ ...other, ...(publication_date && { publication_date }) }], totals),
    )
    const adapter = source('federal-register-eo-feed', {
      usWindow,
      testEndpoints: { origins: { 'https://www.federalregister.gov': origin } },
    })
    expect((await adapter.acquire({ acquiredAt })).kind).toBe(kind)
  },
)
it('refuses a scan whose floor no day has reached', async () => {
  const adapter = source('federal-register-eo-feed', {
    usWindow: { ...usWindow, start: '2026-11-02', federalRegisterScanFloor: '2026-11-02' },
    testEndpoints: { origins: { 'https://www.federalregister.gov': 'http://127.0.0.1:1' } },
  })
  expect(await adapter.acquire({ acquiredAt })).toEqual({
    kind: 'unavailable',
    reason: 'Federal Register cutoff precedes its scan floor',
  })
})
it('finds the Federal Register unchanged while no order was added, though the scan says how far it went', async () => {
  let results = [other]
  const origin = await server((request, response) => {
    const url = new URL(request.url ?? '/', 'https://www.federalregister.gov')
    const through = url.searchParams.get('conditions[publication_date][lte]')
    sendUndated(
      response,
      JSON.stringify({
        description: `Documents published to ${through}`,
        count: results.length,
        total_pages: 1,
        results,
      }),
    )
  })
  const adapter = source('federal-register-eo-feed', {
    usWindow,
    testEndpoints: { origins: { 'https://www.federalregister.gov': origin } },
  })
  const first = await adapter.probe({ previous: null, observedAt: acquiredAt })
  const nextDay = instantSchema.parse('2026-11-04T00:00:00.000Z')
  expect((await adapter.probe({ previous: first, observedAt: nextDay })).kind).toBe('unchanged')
  results = [other, { ...other, document_number: '2025-004' }]
  expect((await adapter.probe({ previous: first, observedAt: nextDay })).kind).toBe('changed')
})
