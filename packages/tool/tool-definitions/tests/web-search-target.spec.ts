import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { commandArguments, deriveDefinition } from '@omne-harness/tool-contract/provider'
import {
  attachWebReleaseSource,
  createWebAuthor,
  DEFAULT_WEB_SEARCH_RESULTS,
  webSearchTarget,
  webToolModule,
} from '@omne-harness/tool-definitions'

const TENANT = { organization: { text: 'org' }, account: { text: 'acc' } } as never
const target = (call: unknown) =>
  webSearchTarget(typeof call === 'string' ? call : JSON.stringify(call))

it('reads the query and the count of a search the way the tool reads them', () => {
  expect(target({ command: 'search', params: { query: 'omne', limit: 8 } })).toEqual({
    query: 'omne',
    limit: 8,
  })
  expect(target({ command: 'search', params: { query: 'omne' } })).toEqual({
    query: 'omne',
    limit: DEFAULT_WEB_SEARCH_RESULTS,
  })
})

const CALLS: readonly (readonly [string, unknown])[] = [
  ['a search with a count', { command: 'search', params: { query: 'omne', limit: 8 } }],
  ['a search without a count', { command: 'search', params: { query: 'omne' } }],
  ['a count written as a string', { command: 'search', params: { query: 'omne', limit: '8' } }],
  ['a field the tool does not know', { command: 'search', params: { query: 'omne', site: 'x' } }],
  ['a blank query', { command: 'search', params: { query: '   ' } }],
  ['a field beside params', { command: 'search', params: { query: 'omne' }, page: 2 }],
  ['another command', { command: 'fetch', params: { url: 'https://example.com' } }],
  ['help with the fields of a search', { command: 'help', params: { query: 'omne' } }],
]

function webAuthor() {
  const construction = readJsonText(
    JSON.stringify({ resultMaxBytes: 1024, maxSearchResults: 10 }),
    {
      maxBytes: 4096,
      maxDepth: 4,
      maxItems: 16,
      maxMembers: 16,
      maxStringLength: 4096,
      maxNumberLength: 32,
    },
  )
  if (construction.kind !== 'ok') throw new Error('construction')
  const created = createWebAuthor(construction.value)
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  return created.ok
}

// The tool at run time: the definition its author derives, the cut to search, its parameter codec.
function executed(call: unknown): boolean {
  const created = { ok: webAuthor() }
  const registration = readToolRegistration(created.ok)
  if (registration?.kind !== 'commands') throw new Error('commands')
  const search = registration.operations.find(([name]) => name === 'search')?.[1]
  if (search === undefined || search.author.kind !== 'ordinary') throw new Error('search')
  const definition = deriveDefinition(
    { asset: { name: 'Web', adoption: webToolModule.executor }, requiredCapabilities: [] },
    created.ok.facts,
  )
  const text = JSON.stringify(call)
  const cut = commandArguments(definition, 'search', {
    original: text,
    effective: text,
    complete: true,
  })
  return !('failure' in cut) && !('failure' in search.author.parameters.parse(cut.ok))
}

it.each(CALLS)('finds a target exactly where the tool would run the search: %s', (_name, call) =>
  expect(target(call) !== null).toBe(executed(call)),
)

it.each([
  ['a count written as a string', { command: 'search', params: { query: 'omne', limit: '8' } }],
  ['a field the tool does not know', { command: 'search', params: { query: 'omne', site: 'x' } }],
  ['a blank query', { command: 'search', params: { query: '   ' } }],
  ['another command', { command: 'fetch', params: { url: 'https://example.com' } }],
  ['help with the fields of a search', { command: 'help', params: { query: 'omne' } }],
  ['text that is not JSON', '{"command":"search","params":'],
])('has no search target for %s', (_name, call) => expect(target(call)).toBeNull())

describe('a search lands on the destination the server reads for the tenant', () => {
  const author = webAuthor()
  const operations = (() => {
    const registration = readToolRegistration(author)
    if (registration?.kind !== 'commands') throw new Error('commands')
    return registration.operations
  })()
  const read = (signal: AbortSignal, title: Record<string, unknown> = { query: 'omne' }) => {
    const search = operations.find(([name]) => name === 'search')?.[1]
    if (search?.releaseTarget === undefined) throw new Error('search reads no target')
    return search.releaseTarget({
      principal: null,
      tenant: TENANT,
      arguments: { kind: 'search', ...title },
      signal,
    })
  }
  const unread = {
    kind: 'unavailable',
    reason: 'The selected search configuration is unavailable.',
  } as const

  it('declares the search, and only the search, as landing on a target', () => {
    const shape = author.facts.implements
    if (shape.kind !== 'commands') throw new Error('commands')
    expect(shape.commands.map(command => [command.name, command.release])).toEqual([
      ['help', { gate: 'read' }],
      ['search', { gate: 'fetch', target: true }],
      ['fetch', { gate: 'fetch' }],
    ])
    expect(
      operations.filter(([, slot]) => slot.releaseTarget !== undefined).map(([name]) => name),
    ).toEqual(['search'])
  })

  it('cannot be judged when nothing reads the destination', async () => {
    expect(await read(new AbortController().signal)).toEqual(unread)
  })

  it('says what the source says of a destination it did not read, and whether it may be read later', async () => {
    for (const said of [
      { kind: 'unavailable', reason: 'the settings are unreadable now', later: true },
      { kind: 'unavailable', reason: 'invalid configuration' },
    ] as const) {
      const signal = new AbortController().signal
      const detach = attachWebReleaseSource(signal, async () => said)
      expect(await read(signal)).toEqual(said)
      detach()
    }
  })

  it('is the destination the attached source reads for the search the tool would run', async () => {
    const asked: unknown[] = []
    const signal = new AbortController().signal
    const rows = [{ label: '接收地址', value: 'https://a.test/search' }] as const
    const detach = attachWebReleaseSource(signal, async input => {
      asked.push(input)
      return { kind: 'target', key: 'fingerprint-A', rows }
    })
    expect(await read(signal)).toEqual({ kind: 'target', key: 'fingerprint-A', rows })
    expect(await read(signal, { query: 'omne', limit: 8 })).toMatchObject({ kind: 'target' })
    expect(asked).toEqual([
      { tenant: TENANT, requested: { query: 'omne', limit: DEFAULT_WEB_SEARCH_RESULTS } },
      { tenant: TENANT, requested: { query: 'omne', limit: 8 } },
    ])
    detach()
    expect(await read(signal)).toEqual(unread)
  })
})
