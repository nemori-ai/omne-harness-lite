import { expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { commandArguments, deriveDefinition } from '@omne-harness/tool-contract/provider'
import {
  createWebAuthor,
  DEFAULT_WEB_SEARCH_RESULTS,
  webSearchTarget,
  webToolModule,
} from '@omne-harness/tool-definitions'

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

// The tool at run time: the definition its author derives, the cut to search, its parameter codec.
function executed(call: unknown): boolean {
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
