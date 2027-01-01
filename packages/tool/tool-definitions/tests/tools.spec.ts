import { ordinaryReturnFixture } from '@omne-harness/tool-contract/testing'
import { describe, expect, it } from 'vitest'
import { judgeContentBlock, type ContentBlock } from '@omne-harness/content-block'
import { readJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { createIndependentToolScope } from '@omne-harness/tool'
import {
  toolsCapabilityOf,
  type ToolsCapability,
  type ToolResult,
  type ToolUsageView,
} from '@omne-harness/tool-contract'
import {
  attachToolsCapability,
  commandArguments,
  commandGuide,
  decodeToolInvocationRef,
  defaultResultPolicy,
  deriveDefinition,
  commandSignature,
  programSignature,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  createFilesAuthor,
  createToolsAuthor,
  filesToolModule,
} from '@omne-harness/tool-definitions'
import { OPEN_LIMITS } from './fixtures/files.ts'
import { executeNamed, told, value } from './run-author.ts'

const limits = {
  maxBytes: 65536,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 256,
  maxStringLength: 32768,
  maxNumberLength: 64,
}
function tree(input: unknown) {
  const parsed = readJsonText(JSON.stringify(input), limits)
  if (parsed.kind !== 'ok') throw new Error('Fixture JSON')
  return parsed.value
}
const adoption = { owner: 'test', name: 'Tools', revision: '1', digest: 'tools-test' }
const reference = value(decodeToolInvocationRef('["tool-invocation",2,"target","admit"]'))
const parent = value(decodeToolInvocationRef('["tool-invocation",2,"parent","admit-parent"]'))
const unavailable = () =>
  fail({ kind: 'unavailable' as const, dependency: 'fixture', diagnostic: 'unused' })
const empty: ToolResult<ToolMessageContentBlock> = {
  content: [],
  attachments: [],
  original: { kind: 'none' },
  data: { kind: 'none' },
}
function capability(patch: Partial<ToolsCapability> = {}): ToolsCapability {
  return {
    search: async () => unavailable(),
    inspect: async () => unavailable(),
    execute: async () => ({ kind: 'rejected', failure: { kind: 'denied', action: 'fixture' } }),
    readResult: async () => empty,
    ...patch,
  }
}
function author(outputModalities = ['text'], resultMaxBytes = 65536) {
  const implementation = value(createToolsAuthor(tree({ resultMaxBytes, outputModalities })))
  return {
    implementation,
    definition: deriveDefinition(
      { asset: { name: 'Tools', adoption }, requiredCapabilities: [], programmable: false },
      implementation.facts,
    ),
  }
}
async function call(
  command: string,
  params: unknown,
  bound?: ToolsCapability,
  outputModalities = ['text'],
  resultMaxBytes = 65536,
) {
  const made = author(outputModalities, resultMaxBytes)
  const registration = readToolRegistration(made.implementation)
  if (registration?.kind !== 'commands') throw new Error('Fixture commands absent')
  const operation = registration.operations.find(([name]) => name === command)?.[1]
  if (operation === undefined || operation.author.kind !== 'structured')
    throw new Error('Fixture structured operation absent')
  const text = JSON.stringify({ command, params })
  const cut = value(
    commandArguments(made.definition, command, { original: text, effective: text, complete: true }),
  )
  const parsed = operation.author.parameters.parse(cut)
  if ('failure' in parsed) return parsed
  let scope = value(
    createIndependentToolScope({
      limits: {
        authorBufferBytes: 65536,
        authorBufferItems: 64,
        authorWaitHistoryBytes: 65536,
        authorWaitHistoryItems: 64,
      },
      signal: new AbortController().signal,
      process: null,
      waits: null,
    }),
  )
  if (bound !== undefined)
    scope = attachToolsCapability(scope, { value: bound, close: async () => {} })
  const { executor } = operation.author
  if (!('execute' in executor)) throw new Error('Expected a command that runs at once')
  const answer = await executeNamed(command, executor, parsed.ok, {}, scope).finally(() =>
    expect(toolsCapabilityOf(scope.context)).toBeUndefined(),
  )
  return operation.author.output.check({ arguments: parsed.ok, value: answer })
}
const textOf = (result: Readonly<{ content: readonly ContentBlock[] }>) =>
  result.content.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n')

const UNSHOWN =
  'read_result ran to its end and its effects stand, but its result cannot be given: it is larger than one answer holds, or of a kind that cannot be shown here. Do not send it again for the result.'
const UNGIVEN =
  'execute ran to its end and its effects stand, but its result cannot be given: what gallery__show gave is larger than one answer holds, or of a kind that cannot be shown here. Do not send it again; read it with Tools read_result, kind "invocation" and reference "[\\"tool-invocation\\",2,\\"target\\",\\"admit\\"]".'

describe('Tools complete author', () => {
  it('publishes five wrapped commands and help from that same declaration', async () => {
    const made = author()
    if (made.definition.kind !== 'commands') throw new Error('Fixture commands absent')
    expect(made.definition.commands.map(command => command.name)).toEqual([
      'help',
      'search',
      'inspect',
      'execute',
      'read_result',
    ])
    expect(made.definition.declarations.outputModalities).toEqual(['text'])
    expect(textOf(value(await call('help', {})))).toBe(commandGuide(made.definition))
    expect(textOf(value(await call('help', { command: 'execute' })))).toBe(
      commandGuide(made.definition, 'execute'),
    )
    const bad = JSON.stringify({ command: 'help', parameters: {} })
    expect(
      commandArguments(made.definition, 'help', { original: bad, effective: bad, complete: true }),
    ).toHaveProperty('failure')
  })

  it('requires an invocation capability for every business command', async () => {
    await expect(call('search', { query: '', after: null, limit: 10 })).rejects.toThrow(
      'search broke inside: the tools of this session cannot be reached from this call. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })

  it('accepts body references and forwards the page cursor unchanged through the trusted capability', async () => {
    const request = { kind: 'body', reference: 'tb1.fixed-body', after: 'tc1.fixed-page' } as const
    let received: unknown
    const bound = capability({
      readResult: async args => {
        received = args
        return empty
      },
    })
    expect(value(await call('read_result', request, bound))).toEqual(empty)
    expect(received).toEqual(request)
    const help = textOf(value(await call('help', { command: 'read_result' })))
    expect(help).toContain('"const":"body"')
  })

  it.each([
    ['search', { query: 'files', after: null, limit: 0 }, 'limit: it takes at least 1'],
    [
      'search',
      { query: 'files', after: null, limit: 3, tenant: 'other' },
      'tenant: there is no such field here; leave it out',
    ],
    ['search', { after: null }, 'query: it is missing'],
    ['inspect', { name: 'Files', extra: true }, 'extra: there is no such field here; leave it out'],
    ['inspect', { name: '' }, 'name: it must not be empty'],
    [
      'execute',
      { name: 'Files', command: 'read', arguments: {}, source: 'direct' },
      'source: there is no such field here; leave it out',
    ],
    [
      'read_result',
      { kind: 'raw', reference: 'x', after: null },
      'kind: it takes one of "result", "body"',
    ],
    [
      'read_result',
      { kind: 'invocation', reference, after: 'cursor' },
      'after: it does not go with kind "invocation"; leave it out',
    ],
    [
      'read_result',
      { kind: 'invocation', reference: 'tr1.WzEsIltcInRvb2wt' },
      'reference: it refers to a stored result: read it with kind "result"',
    ],
    [
      'read_result',
      { kind: 'invocation', reference: 'tc1.WzEsIltcInRvb2wt' },
      'reference: it is where a page goes on: give it as after',
    ],
    [
      'read_result',
      { kind: 'forwarding', reference: 'nothing' },
      'reference: it is no reference of kind "forwarding"',
    ],
    [
      'execute',
      { name: 'Shell', command: 'execute', intent: 'list the files', arguments: {} },
      'intent: it goes beside command, outside params; move it there',
    ],
  ])(
    'rejects invalid closed parameters for %s and says what is wrong',
    async (command, params, why) => {
      expect(await call(command, params)).toMatchObject({
        failure: { kind: 'invalid', reason: expect.stringContaining(why) },
      })
    },
  )

  it('search takes the query alone: after left out starts at the beginning and limit left out reads ten', async () => {
    const seen: unknown[] = []
    const bound = capability({
      search: async args => {
        seen.push(args)
        return succeed({ entries: [], next: null })
      },
    })
    await call('search', { query: 'mail' }, bound)
    await call('search', { query: 'mail', limit: 5 }, bound)
    await call('search', { query: 'mail', after: 'opaque-next' }, bound)
    expect(seen).toEqual([
      { query: 'mail', after: null, limit: 10 },
      { query: 'mail', after: null, limit: 5 },
      { query: 'mail', after: 'opaque-next', limit: 10 },
    ])
    expect(textOf(value(await call('help', {})))).toContain(
      '\nsearch {query, after?, limit?, programmable?} - ',
    )
  })

  it('shows lawful resident metadata and returns the exact next cursor', async () => {
    const files = value(
      filesToolModule.createAuthor(
        tree({ resultMaxBytes: 4096, publishMaxBytes: 1_048_576, ...OPEN_LIMITS }),
      ),
    )
    const definition = deriveDefinition(
      {
        asset: { name: 'Files', adoption: { ...adoption, name: 'Files' } },
        requiredCapabilities: [],
      },
      files.facts,
    )
    const seen: unknown[] = []
    const reply = value(
      await call(
        'search',
        { query: 'open', after: null, limit: 2 },
        capability({
          search: async args => {
            seen.push(args)
            return succeed({
              entries: [
                {
                  kind: 'available',
                  definition,
                  executor: filesToolModule.executor,
                  layer: { kind: 'official' },
                  resident: false,
                },
              ],
              next: 'opaque-next',
            })
          },
        }),
      ),
    )
    expect(seen).toEqual([{ query: 'open', after: null, limit: 2 }])
    const text = textOf(reply)
    expect(text).toContain('Files (16 commands)')
    expect(text).toContain('"after": "opaque-next"')
    // C103: each command carries its parameter signature, derived as the usage line of inspect is.
    if (definition.kind !== 'commands') throw new Error('Files has commands')
    for (const command of definition.commands) {
      expect(text).toContain(`  ${command.name} ${commandSignature(command.parameters)} - `)
    }
  })

  it('search with programmable: true asks only for what a program can call and shows the functions of each tool', async () => {
    const files = value(
      createFilesAuthor(tree({ resultMaxBytes: 1024, publishMaxBytes: 1_048_576, ...OPEN_LIMITS })),
    )
    const definition = deriveDefinition(
      { asset: { name: 'Files', adoption }, requiredCapabilities: [], programmable: true },
      files.facts,
    )
    const seen: unknown[] = []
    const found = capability({
      search: async args => {
        seen.push(args)
        return succeed({
          entries: [
            {
              kind: 'available',
              definition,
              executor: filesToolModule.executor,
              layer: { kind: 'official' },
              resident: false,
            },
          ],
          next: null,
        })
      },
    })
    const asked = { query: 'read', after: null, limit: 5 }
    const narrowed = textOf(value(await call('search', { ...asked, programmable: true }, found)))
    expect(narrowed).toContain('declare const Files: {')
    // Without the condition, and with false, the call and its answer are what they were.
    const plain = textOf(value(await call('search', asked, found)))
    expect(plain).not.toContain('declare const Files:')
    expect(textOf(value(await call('search', { ...asked, programmable: false }, found)))).toBe(
      plain,
    )
    expect(seen).toEqual([{ ...asked, programmable: true }, asked, asked])
    for (const programmable of ['true', 1, null])
      expect(await call('search', { ...asked, programmable }, found)).toHaveProperty('failure')
  })

  it('search takes a text query, a cursor that is text or null, and a page of at least one', async () => {
    const seen: unknown[] = []
    const found = capability({
      search: async args => {
        seen.push(args)
        return succeed({ entries: [], next: null })
      },
    })
    const asked = { query: 'read', after: null, limit: 1 }
    expect(await call('search', asked, found)).not.toHaveProperty('failure')
    expect(await call('search', { ...asked, after: 'cursor' }, found)).not.toHaveProperty('failure')
    for (const wrong of [
      { ...asked, limit: 0 },
      { ...asked, limit: '5' },
      { ...asked, query: 5 },
      { ...asked, after: 5 },
    ])
      expect(await call('search', wrong, found)).toHaveProperty('failure')
    expect(seen).toEqual([asked, { ...asked, after: 'cursor' }])
  })

  it('shrinks search limit when a page exceeds resultMaxBytes and advises inspect when one huge tool still overflows', async () => {
    const files = value(
      createFilesAuthor(tree({ resultMaxBytes: 1024, publishMaxBytes: 1_048_576, ...OPEN_LIMITS })),
    )
    const definition = deriveDefinition(
      { asset: { name: 'Files', adoption }, requiredCapabilities: [] },
      files.facts,
    )
    const entry = {
      kind: 'available' as const,
      definition,
      executor: filesToolModule.executor,
      layer: { kind: 'official' as const },
      resident: false,
    }
    const shrunk = value(
      await call(
        'search',
        { query: 'file', limit: 4 },
        capability({
          search: async ({ limit: lim }) =>
            succeed({
              entries: Array.from({ length: lim }, (_, idx) => ({
                ...entry,
                definition: { ...definition, name: `Files${String(idx)}` },
              })),
              next: 'next-tok',
            }),
        }),
        ['text'],
        4800,
      ),
    )
    expect(textOf(shrunk)).toContain('of 4 asked (shrunk to fit one result)')
    const tooBig = value(
      await call(
        'search',
        { query: 'file', limit: 2 },
        capability({
          search: async () => succeed({ entries: [entry], next: 'after-big' }),
        }),
        ['text'],
        768,
      ),
    )
    expect(textOf(tooBig)).toContain('Files has too many commands to list in one search result.')
  })

  it.each(['schema', 'executor-owned'] as const)(
    'inspect gives the complete %s command parameters',
    async kind => {
      const definition = author().definition
      const schema = {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      }
      const usage = 'search <query>; quote queries containing spaces'
      const seen: unknown[] = []
      const reply = value(
        await call(
          'inspect',
          { name: 'Tools', command: 'search' },
          capability({
            inspect: async args => {
              seen.push(args)
              return succeed({
                kind: 'available',
                definition,
                executor: adoption,
                layer: { kind: 'official' },
                usage: {
                  definition: adoption,
                  command: 'search',
                  description: 'Find a lawful nonresident tool.',
                  parameters:
                    kind === 'schema'
                      ? { schema: tree(schema), vocabulary: adoption, descriptions: [] }
                      : { kind: 'executor-owned', usage, protocol: adoption },
                  returns: ordinaryReturnFixture(adoption),
                },
              })
            },
          }),
        ),
      )
      expect(seen).toEqual([{ name: 'Tools', command: 'search' }])
      const [overview, command, description, parameters] = textOf(reply).split('\n')
      expect(JSON.parse(overview ?? 'null')).toMatchObject({
        name: 'Tools',
        programmable: false,
        availability: 'available',
      })
      expect(command).toBe('command: search')
      expect(description).toBe('Find a lawful nonresident tool.')
      expect(parameters).toBe(`parameters: ${kind === 'schema' ? JSON.stringify(schema) : usage}`)
      expect(textOf(reply)).toContain(
        'Returns fixture-value@1. Model body: text. Program data: none.',
      )
      expect(textOf(reply)).toContain(
        'Return value schema fixture-value@1 (sha256:fixture-value): {}',
      )
    },
  )

  it.each(['available', 'known-unavailable'] as const)(
    'inspect shows an overview without inventing command parameters for %s',
    async kind => {
      const definition = author().definition
      const view: ToolUsageView =
        kind === 'available'
          ? { kind, definition, executor: adoption, layer: { kind: 'official' }, usage: null }
          : { kind, definition, reason: 'model-output-incompatible', usage: null }
      const reply = value(
        await call(
          'inspect',
          { name: 'Tools', command: null },
          capability({ inspect: async () => succeed(view) }),
        ),
      )
      const result = JSON.parse(textOf(reply))
      expect(result).toMatchObject({
        name: 'Tools',
        programmable: false,
        availability: kind,
        next: 'Inspect one command for its parameter and return schemas.',
      })
      expect(result.commands.map((command: { name: string }) => command.name)).toEqual([
        'help',
        'search',
        'inspect',
        'execute',
        'read_result',
      ])
      expect(
        result.commands.every((command: { summary: string }) => command.summary.length > 0),
      ).toBe(true)
      expect(result).not.toHaveProperty('parameters')
    },
  )

  it('inspect gives the functions of a programmable tool as a TypeScript declaration', async () => {
    const files = value(
      createFilesAuthor(tree({ resultMaxBytes: 1024, publishMaxBytes: 1_048_576, ...OPEN_LIMITS })),
    )
    const definition = deriveDefinition(
      { asset: { name: 'Files', adoption }, requiredCapabilities: [], programmable: true },
      files.facts,
    )
    const view: ToolUsageView = {
      kind: 'available',
      definition,
      executor: adoption,
      layer: { kind: 'official' },
      usage: null,
    }
    const reply = value(
      await call(
        'inspect',
        { name: 'Files', command: null },
        capability({ inspect: async () => succeed(view) }),
      ),
    )
    const result = JSON.parse(textOf(reply))
    expect(result.programmable).toBe(true)
    expect(result.program).toBe(programSignature(definition))
    expect(result.program).toContain('declare const Files: {')
    expect(result.program).toContain('read(params: { path: string;')
    expect(result.program).not.toContain('open(')
    const plain = { ...view, definition: { ...definition, programmable: false } }
    const other = value(
      await call(
        'inspect',
        { name: 'Files', command: null },
        capability({ inspect: async () => succeed(plain) }),
      ),
    )
    expect(JSON.parse(textOf(other))).not.toHaveProperty('program')
  })

  it.each(['waiting', 'commit-unknown'] as const)(
    'retains both references for %s without calling completion a success',
    async reason => {
      const reply = value(
        await call(
          'execute',
          { name: 'Files', command: 'read', arguments: { path: '/a' } },
          capability({
            execute: async intent => {
              expect(intent.name).toBe('Files')
              expect(intent.arguments).toEqual(tree({ path: '/a' }))
              return { kind: 'pending', reason, reference, parent }
            },
          }),
        ),
      )
      expect(JSON.parse(textOf(reply))).toMatchObject({
        state: 'pending',
        reference,
        parent,
        next: {
          command: 'read_result',
          params: {
            kind: reason === 'waiting' ? 'invocation' : 'forwarding',
            reference: reason === 'waiting' ? reference : parent,
            after: null,
          },
        },
      })
    },
  )

  it.each([
    [
      'suspended',
      true,
      /待你决定.*Tell the person it waits\. What comes of it reaches you as a system reminder/u,
    ],
    ['suspended', undefined, /待你决定.*Tell the person it waits, and read it again later\.$/u],
    ['waiting', true, /The target goes on\. What comes of it reaches you as a system reminder/u],
    ['background', undefined, /completion\. Ending observation does not stop the target\.$/u],
    ['commit-unknown', true, /completion\. Ending observation does not stop the target\.$/u],
  ] as const)(
    'a pending answer (%s, told %s) says that the outcome comes by itself only when it does',
    async (reason, told, note) => {
      const answer = { kind: 'pending', reason, reference, parent } as const
      const reply = value(
        await call(
          'execute',
          { name: 'Files', command: 'read', arguments: { path: '/a' } },
          capability({ execute: async () => (told ? { ...answer, told } : answer) }),
        ),
      )
      expect(JSON.parse(textOf(reply)).note).toMatch(note)
    },
  )

  it('says of a target that goes on what its tool said of the way it goes', async () => {
    const answered = async (more: object) => {
      const answer = { kind: 'pending', reason: 'background', reference, parent, ...more } as const
      const given = { name: 'Models', command: 'chat', arguments: {} }
      const tools = capability({ execute: async () => answer })
      return JSON.parse(textOf(value(await call('execute', given, tools)))) as object
    }
    expect(await answered({ note: 'It goes the cheap way.' })).toMatchObject({
      says: 'It goes the cheap way.',
    })
    expect(await answered({})).not.toHaveProperty('says')
  })

  it('keeps association unknown recoverable at the original parent slot', async () => {
    const reply = value(
      await call(
        'execute',
        { name: 'Files', command: 'read', arguments: {} },
        capability({ execute: async () => ({ kind: 'association-unknown', parent }) }),
      ),
    )
    expect(JSON.parse(textOf(reply))).toMatchObject({
      state: 'association-unknown',
      next: { params: { kind: 'forwarding', reference: parent } },
    })
  })

  it('says of a target that was not taken in time that nothing was done and to call it again', async () => {
    const said = await told(() =>
      call(
        'execute',
        { name: 'Files', command: 'read', arguments: {} },
        capability({ execute: async () => ({ kind: 'not-executed', parent }) }),
      ),
    )
    expect(said).toBe(
      'execute did not run: Files was not taken in time, and this call of it never will be. Nothing was done; send the same call again.',
    )
  })

  it('preserves image references for a compatible author and refuses them for the text release', async () => {
    const judged = judgeContentBlock({
      kind: 'image',
      id: 'image',
      visibility: { toHuman: true, toModel: true },
      ref: {
        storage: 'test',
        key: 'image',
        mediaType: 'image/png',
        bytes: '12',
        digest: 'sha256:test',
      },
      transcript: null,
    })
    if ('rejected' in judged) throw new Error(judged.rejected)
    const content = value(defaultResultPolicy.judge(judged.ok))
    const result = { ...empty, content: [content] }
    const bound = capability({ readResult: async () => result })
    expect(
      value(
        await call(
          'read_result',
          { kind: 'result', reference: 'opaque-fixed-reference', after: null },
          bound,
          ['text', 'image', 'voice', 'video'],
        ),
      ),
    ).toEqual(result)
    const asked = { kind: 'result', reference: 'opaque-fixed-reference', after: null }
    await expect(call('read_result', asked, bound)).rejects.toThrow(UNSHOWN)
  })

  it('carries what the target gave back as it is, in the text release too: the target declared what its result carries (TL-83)', async () => {
    const block = (kind: 'image' | 'file', mediaType: string) => {
      const judged = judgeContentBlock({
        kind,
        id: kind,
        visibility: { toHuman: true, toModel: true },
        ref: { storage: 'test', key: kind, mediaType, bytes: '12', digest: 'sha256:test' },
        transcript: null,
        ...(kind === 'file' ? { name: 'report.pdf' } : {}),
      })
      if ('rejected' in judged) throw new Error(judged.rejected)
      return value(defaultResultPolicy.judge(judged.ok))
    }
    const carried = {
      ...empty,
      content: [block('image', 'image/png'), block('file', 'application/pdf')],
    }
    const bound = capability({
      execute: async () => ({
        kind: 'completed',
        reference,
        result: 'r-1' as never,
        value: carried,
      }),
      readResult: async () => carried,
    })
    expect(
      value(await call('execute', { name: 'gallery__show', command: 'run', arguments: {} }, bound)),
    ).toEqual(carried)
    expect(
      value(await call('read_result', { kind: 'invocation', reference, after: null }, bound)),
    ).toEqual(carried)
    expect(
      value(
        await call('read_result', { kind: 'forwarding', reference: parent, after: null }, bound),
      ),
    ).toEqual(carried)
    await expect(
      call('read_result', { kind: 'result', reference, after: null }, bound),
    ).rejects.toThrow(UNSHOWN)
  })

  it('a carried result over the budget is still refused', async () => {
    const words = judgeContentBlock({
      kind: 'text',
      id: 'words',
      visibility: { toHuman: true, toModel: true },
      text: 'x'.repeat(70_000),
    })
    if ('rejected' in words) throw new Error(words.rejected)
    const big = { ...empty, content: [value(defaultResultPolicy.judge(words.ok))] }
    const bound = capability({
      execute: async () => ({ kind: 'completed', reference, result: 'r-1' as never, value: big }),
    })
    await expect(
      call('execute', { name: 'gallery__show', command: 'run', arguments: {} }, bound),
    ).rejects.toThrow(UNGIVEN)
  })
})
