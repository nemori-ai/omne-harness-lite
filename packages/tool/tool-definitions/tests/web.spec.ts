import { describe, expect, it, vi } from 'vitest'
import { createIndependentToolScope } from '@omne-harness/tool'
import { readJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  attachToolsCapability,
  commandArguments,
  commandGuide,
  deriveDefinition,
  judgeToolDefinition,
  markProgramCall,
} from '@omne-harness/tool-contract/provider'
import { toolAssetBody, toolBodyContract, toolsCapabilityOf } from '@omne-harness/tool-contract'
import {
  attachWebAccess,
  createWebAuthor,
  webAccessOf,
  webToolModule,
  type FetchedPage,
  type SearchHit,
  type WebAccess,
  type WebFailure,
} from '@omne-harness/tool-definitions'
import { executeNamed, told } from './run-author.ts'

function scope() {
  const answer = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}
function json(value: unknown) {
  const parsed = readJsonText(JSON.stringify(value), {
    maxBytes: 1048576,
    maxDepth: 12,
    maxItems: 128,
    maxMembers: 32,
    maxStringLength: 1048576,
    maxNumberLength: 32,
  })
  if (parsed.kind !== 'ok') throw new Error('test JSON')
  return parsed.value
}
const hits: readonly SearchHit[] = [
  {
    title: 'Node.js permissions',
    url: 'https://nodejs.org/api/permissions.html',
    publishedAt: '2026-05-01T00:00:00.000Z',
    excerpt: 'The Permission Model is a mechanism for restricting access to resources.',
  },
  { title: '掘金文章', url: 'https://juejin.cn/post/1', excerpt: '中文摘录。' },
]
const page: FetchedPage = {
  finalUrl: 'https://example.test/final',
  mediaType: 'text/html',
  markdown: '# Title\n\nBody with 中文.',
  truncated: false,
}
function access(
  search: Awaited<ReturnType<WebAccess['search']>>,
  fetch: Awaited<ReturnType<WebAccess['fetch']>> = { ok: page },
): WebAccess & { search: ReturnType<typeof vi.fn>; fetch: ReturnType<typeof vi.fn> } {
  return { search: vi.fn(async () => search), fetch: vi.fn(async () => fetch) }
}
function fixture(construction: object = { resultMaxBytes: 1048576, maxSearchResults: 10 }) {
  const created = createWebAuthor(json(construction))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const implementation = created.ok
  const registration = readToolRegistration(implementation)
  if (registration?.kind !== 'commands') throw new Error('commands')
  const operations = registration.operations
  const definition = deriveDefinition(
    { asset: { name: 'Web', adoption: webToolModule.executor }, requiredCapabilities: [] },
    implementation.facts,
  )
  function decode(command: string, params: unknown) {
    const operation = operations.find(([name]) => name === command)?.[1]
    if (operation === undefined || operation.author.kind !== 'ordinary')
      throw new Error('ordinary command')
    const text = JSON.stringify({ command, params })
    const cut = commandArguments(definition, command, {
      original: text,
      effective: text,
      complete: true,
    })
    const parsed = 'failure' in cut ? cut : operation.author.parameters.parse(cut.ok)
    return { operation: operation.author, parsed }
  }
  async function raw(command: string, params: unknown, web?: WebAccess, fromProgram = false) {
    const { operation, parsed } = decode(command, params)
    if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
    const execution = web === undefined ? scope() : attachWebAccess(scope(), web)
    if (fromProgram) markProgramCall(execution)
    const { executor } = operation
    if (!('execute' in executor)) throw new Error('ordinary command')
    const value = await executeNamed(command, executor, parsed.ok, null, execution)
    const checked = operation.output.check({ arguments: parsed.ok, value })
    if ('failure' in checked) throw new Error(JSON.stringify(checked.failure))
    const bytes = operation.codec.encode(checked.ok)
    if ('failure' in bytes) throw new Error(JSON.stringify(bytes.failure))
    const decoded = operation.codec.decode(bytes.ok)
    if ('failure' in decoded) throw new Error(JSON.stringify(decoded.failure))
    const rendered = operation.renderer.render(decoded.ok)
    if ('failure' in rendered) throw new Error(JSON.stringify(rendered.failure))
    return { text: rendered.ok, value: decoded.ok as unknown }
  }
  const run = async (command: string, params: unknown, web?: WebAccess) =>
    (await told(async () => (await raw(command, params, web)).text)) as string
  return { implementation, definition, decode, run, raw }
}
const BEGIN = '[external data begins'
const END = '[external data ends]'

describe('Web author: declaration and help', () => {
  it('publishes one wrapped declaration with help, search and fetch, no environment and one search configuration setting', async () => {
    const test = fixture()
    expect(judgeToolDefinition(test.definition)).toHaveProperty('ok')
    if (test.definition.kind !== 'commands') throw new Error('commands')
    expect(test.definition.encoding).toBe('wrapped')
    expect(test.definition.commands.map(item => item.name)).toEqual(['help', 'search', 'fetch'])
    expect(test.implementation.facts.backgroundAllowed).toBe(false)
    expect(test.implementation.facts.declarations).toMatchObject({
      environment: null,
      inputModalities: ['text'],
      outputModalities: ['text'],
    })
    expect(test.implementation.facts.declarations.settings?.items).toEqual([
      expect.objectContaining({
        path: ['searchConfiguration'],
        category: 'binding',
        sensitive: false,
      }),
    ])
    expect(test.implementation.facts.description).not.toContain('{"command"')
    // Without this every request carries, models fetch many pages one by one into the conversation.
    expect(test.implementation.facts.description).toMatch(
      /do not call fetch directly for a page you need only a part of, or for several pages/u,
    )
    const help = await test.run('help', {})
    expect(help).toBe(`done Web help\n${commandGuide(test.definition)}`)
    expect(help).toContain('\nsearch {query, limit?} - ')
    expect(help).toContain('\nfetch {url} - ')
    const search = await test.run('help', { name: 'search' })
    expect(search).toBe(`done Web help search\n${commandGuide(test.definition, 'search')}`)
    expect(search).toContain('Usage: Web {"command": "search", "params": {query, limit?}}')
    expect(search).toContain('search configuration')
    expect(test.decode('help', { name: 'browse' }).parsed).toHaveProperty('failure')
  })

  it('projects the selected asset as a public holding reference', () => {
    const test = fixture()
    const projected = toolBodyContract().settings?.(toolAssetBody(test.definition), {
      capabilityName: test.definition.name,
      definition: test.definition.adoption.digest,
    })
    expect(projected?.items).toEqual([
      expect.objectContaining({
        id: 'searchConfiguration',
        category: 'binding',
        sensitivity: 'ordinary',
        default: { kind: 'absent' },
        valueSchema: expect.objectContaining({ type: 'object', title: 'Web search configuration' }),
      }),
    ])
    expect(projected?.items[0]?.presentation).toMatchObject({ adoption: 'next-read' })
    expect(projected?.items[0]?.presentation.clear).toContain('fetch')
  })

  it('the definition does not depend on the construction values (the release manifest fixes it)', () => {
    const small = fixture({ resultMaxBytes: 1, maxSearchResults: 1 })
    const large = fixture({ resultMaxBytes: 65536, maxSearchResults: 10 })
    expect(JSON.stringify(small.definition)).toBe(JSON.stringify(large.definition))
  })

  it('requires both positive construction values', () => {
    expect(createWebAuthor(json({ resultMaxBytes: 4096 }))).toMatchObject({
      failure: {
        field: 'construction',
        reason: 'maxSearchResults: it is missing; it takes a whole number',
      },
    })
    expect(createWebAuthor(json({ resultMaxBytes: 4096, maxSearchResults: 0 }))).toMatchObject({
      failure: { field: 'construction', reason: 'maxSearchResults: it takes at least 1' },
    })
    expect(
      createWebAuthor(json({ resultMaxBytes: 4096, maxSearchResults: 5, exaKey: 'x' })),
    ).toMatchObject({ failure: { field: 'construction' } })
  })
})

describe('Web author: search', () => {
  it('lists title, url, optional publication time and excerpt inside external data marks', async () => {
    const test = fixture()
    const web = access({ ok: hits })
    const text = await test.run('search', { query: 'node permissions', limit: 3 }, web)
    expect(web.search).toHaveBeenCalledWith(
      { query: 'node permissions', limit: 3 },
      expect.any(AbortSignal),
    )
    expect(text.startsWith('done Web search query="node permissions" results=2\n')).toBe(true)
    const begin = text.indexOf(BEGIN)
    const end = text.indexOf(END)
    expect(begin).toBeGreaterThan(0)
    expect(end).toBeGreaterThan(begin)
    const body = text.slice(begin, end)
    expect(body).toContain(
      '1. Node.js permissions\n   url=https://nodejs.org/api/permissions.html\n',
    )
    expect(body).toContain('   published=2026-05-01T00:00:00.000Z\n')
    expect(body).toContain('   The Permission Model is a mechanism')
    expect(body).toContain('2. 掘金文章\n   url=https://juejin.cn/post/1\n   中文摘录。')
    expect(body).not.toContain('published=undefined')
  })

  it('zero results is a success that says there are no results, not a failure', async () => {
    const test = fixture()
    const text = await test.run('search', { query: 'nothing here' }, access({ ok: [] }))
    expect(text.startsWith('done Web search query="nothing here" results=0\n')).toBe(true)
    expect(text).toContain('no results')
    expect(text).not.toMatch(/^(unavailable|upstream|network) /u)
  })

  it('uses the default count without limit and reduces a limit above maxSearchResults to it', async () => {
    const test = fixture({ resultMaxBytes: 1048576, maxSearchResults: 4 })
    const web = access({ ok: [] })
    await test.run('search', { query: 'q' }, web)
    expect(web.search).toHaveBeenLastCalledWith({ query: 'q', limit: 4 }, expect.any(AbortSignal))
    await test.run('search', { query: 'q', limit: 99 }, web)
    expect(web.search).toHaveBeenLastCalledWith({ query: 'q', limit: 4 }, expect.any(AbortSignal))
    const wide = fixture({ resultMaxBytes: 1048576, maxSearchResults: 10 })
    const other = access({ ok: [] })
    await wide.run('search', { query: 'q' }, other)
    expect(other.search).toHaveBeenLastCalledWith({ query: 'q', limit: 5 }, expect.any(AbortSignal))
  })

  it('refuses invalid parameters before the port is called', () => {
    const test = fixture()
    expect(test.decode('search', { query: 'q', limit: 0 }).parsed).toMatchObject({
      failure: { kind: 'invalid', reason: 'limit: it takes at least 1' },
    })
    expect(test.decode('search', { query: 'q', limit: 1.5 }).parsed).toHaveProperty('failure')
    expect(test.decode('search', { query: '   ' }).parsed).toMatchObject({
      failure: { kind: 'invalid', reason: 'query: it must not be blank' },
    })
    expect(test.decode('search', {}).parsed).toMatchObject({
      failure: { kind: 'invalid', reason: 'query: it is missing; it takes text in quotes' },
    })
    expect(test.decode('search', { query: 'q', tenant: 't' }).parsed).toMatchObject({
      failure: { kind: 'invalid', reason: 'tenant: there is no such field here; leave it out' },
    })
    expect(test.decode('fetch', { url: '' }).parsed).toMatchObject({
      failure: { kind: 'invalid', reason: 'url: it must not be empty' },
    })
    expect(test.decode('fetch', { url: 'https://a', limit: 1 }).parsed).toHaveProperty('failure')
  })
})

describe('Web author: fetch', () => {
  it('writes the final url, the media type and the Markdown body inside external data marks', async () => {
    const test = fixture()
    const web = access({ ok: [] })
    const text = await test.run('fetch', { url: 'https://example.test/start' }, web)
    expect(web.fetch).toHaveBeenCalledWith(
      { url: 'https://example.test/start' },
      expect.any(AbortSignal),
    )
    expect(
      text.startsWith(
        'done Web fetch url=https://example.test/final media_type=text/html truncated=false\n',
      ),
    ).toBe(true)
    expect(text).toContain(`${BEGIN}`)
    expect(text).toContain('\n# Title\n\nBody with 中文.\n')
    expect(text.trimEnd().endsWith(END)).toBe(true)
  })

  it('says truncated=true when the provider cut the body', async () => {
    const test = fixture()
    const web = access({ ok: [] }, { ok: { ...page, truncated: true } })
    const text = await test.run('fetch', { url: 'https://example.test/big' }, web)
    expect(text).toContain(' truncated=true\n')
    expect(text).toContain('cut the page body')
  })

  it('a body over resultMaxBytes is cut with the tool truncation marker and stays within the bound', async () => {
    const test = fixture({ resultMaxBytes: 600, maxSearchResults: 5 })
    const long = { ...page, markdown: 'x'.repeat(5000) }
    const text = await test.run(
      'fetch',
      { url: 'https://example.test/long' },
      access({ ok: [] }, { ok: long }),
    )
    expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(600)
    expect(text).toMatch(/\n\[bytes \d+ to \d+ of \d+ are not shown here\]\n/u)
    expect(text.startsWith('done Web fetch url=')).toBe(true)
    expect(text.trimEnd().endsWith(END)).toBe(true)
  })
})

describe('Web author: failures', () => {
  const told: readonly ['search' | 'fetch', WebFailure, string][] = [
    [
      'search',
      { kind: 'unconfigured' },
      'search did not run: searching needs a key, and the settings of Exa have none. First ask the person to set apiKey in the settings of Exa; Web fetch works without it. Then send the same call again.',
    ],
    [
      'search',
      { kind: 'denied' },
      'search did not run: this session may not use the search key. Nothing in this call changes that: take another way, or tell the person.',
    ],
    [
      'search',
      { kind: 'key-refused' },
      'search did not run: the search provider did not accept the key set for it. Ask the person to correct the key in the search settings; until then only Web fetch works.',
    ],
    [
      'search',
      { kind: 'misconfigured', diagnostic: 'the endpoint is no address' },
      'search did not run: the search settings cannot be used: the endpoint is no address. Sending it again will not help. Instead: ask the person to correct the search settings.',
    ],
    [
      'search',
      { kind: 'changed' },
      'search did not run: the search settings changed after this search was allowed. Nothing was done; send the same call again.',
    ],
    [
      'search',
      { kind: 'quota-exhausted' },
      'search did not run: the search provider has no credits left for this key. First ask the person to add credits, or to set another key; Web fetch works without them. Then send the same call again.',
    ],
    [
      'search',
      { kind: 'rate-limited' },
      'search did not run: the search provider limits how often it is asked. Nothing was done; send the same call again in a minute.',
    ],
    [
      'search',
      { kind: 'upstream', status: 503 },
      'search: the remote server refused it. Its words: HTTP 503. That may pass: the same call may be sent again in a minute.',
    ],
    [
      'fetch',
      { kind: 'upstream', status: 503 },
      'fetch: the remote server refused it. Its words: HTTP 503. That may pass: the same call may be sent again in a minute.',
    ],
    [
      'fetch',
      { kind: 'upstream', status: 404 },
      'fetch: the remote server refused it. Its words: HTTP 404. The same call will get the same answer: check the address, or use another source.',
    ],
    [
      'fetch',
      { kind: 'invalid-url' },
      'fetch did not run: one thing to correct. url: it takes an absolute http or https address without a user name or password; you gave "https://x.test/".',
    ],
    [
      'fetch',
      { kind: 'bad-redirect', to: 'ftp://x.test/a' },
      'fetch did not run: the page sent the reader on to "ftp://x.test/a", which is no http or https page; the url you gave is well formed. Sending it again will not help. Instead: use another source.',
    ],
    [
      'fetch',
      { kind: 'redirect-limit' },
      'fetch did not run: the page sent the reader on more often than is followed. Sending it again will not help. Instead: use another source.',
    ],
    [
      'search',
      { kind: 'timeout' },
      'Web search: the search provider did not answer within the time limit. A search changes nothing, so the same call may be sent again; it may be charged again.',
    ],
    [
      'fetch',
      { kind: 'timeout' },
      'Web fetch: the page did not answer within the time limit. Reading a page changes nothing, so the same call may be sent again.',
    ],
    [
      'search',
      { kind: 'too-large' },
      'search did not run: the search or its answer is larger than is taken. Sending it again will not help. Instead: send a shorter query, or a smaller limit.',
    ],
    [
      'fetch',
      { kind: 'not-text', mediaType: 'image/png' },
      'fetch did not run: the page is image/png, not text. Sending it again will not help. Instead: look for the same content as a page; with Shell among your tools, download it, and with Files among your tools, open then shows a picture, a recording, a PDF, an Office file or a video.',
    ],
    [
      'search',
      { kind: 'network', diagnostic: 'ECONNREFUSED' },
      'Web search: the search provider could not be reached (ECONNREFUSED). A search changes nothing, so the same call may be sent again; it may be charged again.',
    ],
    [
      'fetch',
      { kind: 'network', diagnostic: 'ECONNREFUSED' },
      'Web fetch: the page could not be reached (ECONNREFUSED); check the address. Reading a page changes nothing, so the same call may be sent again.',
    ],
    [
      'search',
      { kind: 'unknown', diagnostic: 'the connection was cut' },
      'Web search: the connection was cut; whether it was answered is not known. A search changes nothing, so the same call may be sent again; it may be charged again.',
    ],
    [
      'fetch',
      { kind: 'unknown', diagnostic: 'the connection was cut' },
      'Web fetch: the connection was cut; whether it was answered is not known. Reading a page changes nothing, so the same call may be sent again.',
    ],
    [
      'search',
      { kind: 'unavailable', diagnostic: 'provider shape' },
      'search broke inside: provider shape. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      'fetch',
      { kind: 'unavailable', diagnostic: 'provider shape' },
      'fetch broke inside: provider shape. This is a fault of the tool, not of your call. Nothing was done.',
    ],
  ]
  it.each(told)(
    '%s says of %j what stopped it and what to do next',
    async (command, failure, text) => {
      const params = command === 'search' ? { query: 'q' } : { url: 'https://x.test/' }
      expect(await fixture().run(command, params, access({ failure }, { failure }))).toBe(text)
    },
  )
  it('unconfigured points to the Exa asset settings; upstream carries the status; not-text the media type', async () => {
    const test = fixture()
    expect(
      await test.run('search', { query: 'q' }, access({ failure: { kind: 'unconfigured' } })),
    ).toBe(
      'search did not run: searching needs a key, and the settings of Exa have none. First ask the person to set apiKey in the settings of Exa; Web fetch works without it. Then send the same call again.',
    )
    expect(
      await test.run(
        'search',
        { query: 'q' },
        access({ failure: { kind: 'upstream', status: 502 } }),
      ),
    ).toBe(
      'search: the remote server refused it. Its words: HTTP 502. That may pass: the same call may be sent again in a minute.',
    )
    expect(
      await test.run(
        'fetch',
        { url: 'https://x.test/' },
        access({ ok: [] }, { failure: { kind: 'not-text', mediaType: 'image/png' } }),
      ),
    ).toBe(
      'fetch did not run: the page is image/png, not text. Sending it again will not help. Instead: look for the same content as a page; with Shell among your tools, download it, and with Files among your tools, open then shows a picture, a recording, a PDF, an Office file or a video.',
    )
    expect(
      await test.run(
        'fetch',
        { url: 'https://x.test/' },
        access(
          { ok: [] },
          {
            failure: {
              kind: 'not-text',
              mediaType: 'application/pdf',
              why: 'it asks for a password',
            },
          },
        ),
      ),
    ).toMatch(
      /^fetch did not run: the page is application\/pdf, not text: it asks for a password\. /u,
    )
    expect(
      await test.run(
        'fetch',
        { url: 'https://x.test/' },
        access({ ok: [] }, { failure: { kind: 'network', diagnostic: 'reset' } }),
      ),
    ).toBe(
      'Web fetch: the page could not be reached (reset); check the address. Reading a page changes nothing, so the same call may be sent again.',
    )
  })
  it('without an attached port, search and fetch answer unavailable; help still answers', async () => {
    const test = fixture()
    expect(await test.run('search', { query: 'q' })).toBe(
      'search broke inside: the web cannot be reached from this call. This is a fault of the tool, not of your call. Nothing was done.',
    )
    expect(await test.run('fetch', { url: 'https://x.test/' })).toBe(
      'fetch broke inside: the web cannot be reached from this call. This is a fault of the tool, not of your call. Nothing was done.',
    )
    expect((await test.run('help', {})).startsWith('done Web help\n')).toBe(true)
  })
})

describe('Web author: what a program is given', () => {
  it('says of every command how it faces a program, and that its values are external data', () => {
    const { facts } = fixture().implementation
    if (facts.implements.kind !== 'commands') throw new Error('commands')
    expect(
      facts.implements.commands.map(one => [
        one.name,
        one.program?.kind,
        one.returns.program.kind === 'json' && one.returns.program.external,
      ]),
    ).toEqual([
      ['help', 'closed', false],
      ['search', 'open', true],
      ['fetch', 'open', true],
    ])
  })

  it('gives the whole page of a fetch and the hits of a search as values', async () => {
    const long = { ...page, markdown: `# Title\n${'| QP-7731 | row |\n'.repeat(4000)}` }
    const test = fixture({ resultMaxBytes: 2048, maxSearchResults: 10 })
    const fetched = await test.raw(
      'fetch',
      { url: 'https://example.test/' },
      access({ ok: hits }, { ok: long }),
      true,
    )
    expect(new TextEncoder().encode(fetched.text).byteLength).toBeLessThanOrEqual(2048)
    expect(fetched.text).toContain('are not shown here')
    expect(fetched.value).toMatchObject({
      data: {
        url: page.finalUrl,
        media_type: 'text/html',
        markdown: long.markdown,
        truncated: false,
      },
    })
    const searched = await test.raw('search', { query: 'q' }, access({ ok: hits }), true)
    const direct = await test.raw('search', { query: 'q' }, access({ ok: hits }))
    expect(direct.value).toEqual({ text: searched.text })
    expect(searched.value).toMatchObject({
      data: {
        results: hits.map(hit => ({ title: hit.title, url: hit.url, excerpt: hit.excerpt })),
      },
    })
  })

  it('gives no value for a failure, so that a program sees one', async () => {
    const test = fixture()
    const late = access({ ok: hits }, { failure: { kind: 'timeout' } })
    await expect(test.raw('fetch', { url: 'https://example.test/' }, late, true)).rejects.toThrow(
      'Web fetch: the page did not answer within the time limit.',
    )
    await expect(test.raw('search', { query: 'q' }, undefined, true)).rejects.toThrow(
      'search broke inside: ',
    )
    const lost = access({ failure: { kind: 'unknown', diagnostic: 'response lost after sending' } })
    await expect(test.raw('search', { query: 'test' }, lost, true)).rejects.toThrow(
      'Web search: response lost after sending; whether it was answered is not known.',
    )
  })
})

describe('attachWebAccess', () => {
  it('keeps the Tools context and clears both attachments before finishing once', async () => {
    const original = scope()
    const finish = vi.fn(original.finish.bind(original))
    const close = vi.fn(async () => {
      expect(webAccessOf(attached.context)).toBeUndefined()
      expect(toolsCapabilityOf(attached.context)).toBeUndefined()
    })
    const tools = {
      search: async () => ({
        failure: { kind: 'unavailable' as const, dependency: 'test', diagnostic: 'offline' },
      }),
      inspect: async () => ({
        failure: { kind: 'unavailable' as const, dependency: 'test', diagnostic: 'offline' },
      }),
      execute: async () => {
        throw new Error('unused')
      },
      readResult: async () => {
        throw new Error('unused')
      },
    }
    const withTools = attachToolsCapability({ ...original, finish }, { value: tools, close })
    const web = access({ ok: [] })
    const attached = attachWebAccess(withTools, web)
    expect(attached.context).toBe(withTools.context)
    expect(webAccessOf(attached.context)).toBe(web)
    expect(toolsCapabilityOf(attached.context)).toBe(tools)
    const first = attached.finish('returned')
    expect(attached.finish('failed')).toBe(first)
    await expect(first).resolves.toHaveProperty('ok')
    expect(webAccessOf(attached.context)).toBeUndefined()
    expect(toolsCapabilityOf(attached.context)).toBeUndefined()
    expect(finish).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })
})
