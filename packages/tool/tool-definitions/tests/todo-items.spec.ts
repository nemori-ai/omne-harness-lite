import { expect, it, vi } from 'vitest'
import { createIndependentToolScope } from '@omne-harness/tool'
import {
  commandArguments,
  commandGuide,
  deriveDefinition,
  attachToolsCapability,
} from '@omne-harness/tool-contract/provider'
import { toolsCapabilityOf } from '@omne-harness/tool-contract'
import {
  createTodoItemsAuthor,
  todoItemsToolModule,
  attachTodoItems,
  todoItemsOf,
  type BoundTodoItems,
  type TodoAuthorReply,
  type TodoAuthorPage,
  type TodoAuthorFailure,
} from '@omne-harness/tool-definitions'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { readJsonText } from '@omne-harness/json-text'
import { executeNamed, told } from './run-author.ts'

const unavailable = {
  failure: { kind: 'unavailable', owner: 'test', diagnostic: 'offline' },
} as const
function bound(): BoundTodoItems {
  return {
    add: vi.fn(async () => unavailable),
    remove: vi.fn(async () => unavailable),
    markComplete: vi.fn(async () => unavailable),
    list: vi.fn(async () => unavailable),
  }
}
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
it('preserves Tools context and clears both attachments before finishing once', async () => {
  const original = scope()
  const finish = vi.fn(original.finish.bind(original))
  const close = vi.fn(async () => {
    expect(todoItemsOf(attached.context)).toBeUndefined()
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
  const todos = bound()
  const attached = attachTodoItems(withTools, todos)
  expect(attached.context).toBe(withTools.context)
  expect(todoItemsOf(attached.context)).toBe(todos)
  expect(toolsCapabilityOf(attached.context)).toBe(tools)
  const first = attached.finish('returned')
  expect(attached.finish('failed')).toBe(first)
  await expect(first).resolves.toHaveProperty('ok')
  expect(todoItemsOf(attached.context)).toBeUndefined()
  expect(toolsCapabilityOf(attached.context)).toBeUndefined()
  expect(finish).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(1)
})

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
function author(maximum = 1048576) {
  const result = createTodoItemsAuthor(json({ resultMaxBytes: maximum }))
  if ('failure' in result) throw new Error(JSON.stringify(result.failure))
  return result.ok
}
it('publishes the actual string return contract for all Todo commands', () => {
  const registration = readToolRegistration(author())
  if (registration?.kind !== 'commands') throw new Error('commands')
  expect(registration.operations).toHaveLength(5)
  for (const [, operation] of registration.operations) {
    expect(operation.returns).toMatchObject({
      kind: 'ordinary',
      value: {
        kind: 'encoded-value',
        codec: operation.author.codec.adoption,
        value: {
          definition: {
            schema: {
              kind: 'object',
              entries: [{ key: 'type', value: { kind: 'string', value: 'string' } }],
            },
          },
        },
      },
      body: { kind: 'text' },
      offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
    })
  }
})
function fixture(maximum = 1048576) {
  const implementation = author(maximum)
  const registration = readToolRegistration(implementation)
  if (registration?.kind !== 'commands') throw new Error('commands')
  const operations = registration.operations
  const definition = deriveDefinition(
    {
      asset: { name: 'TodoItems', adoption: todoItemsToolModule.executor },
      requiredCapabilities: [],
    },
    implementation.facts,
  )
  function decode(command: string, params: unknown, extra = {}) {
    const operation = operations.find(([name]) => name === command)?.[1]
    if (operation === undefined || operation.author.kind !== 'ordinary')
      throw new Error('ordinary command')
    const text = JSON.stringify({ command, params, ...extra })
    const cut = commandArguments(definition, command, {
      original: text,
      effective: text,
      complete: true,
    })
    const parsed = 'failure' in cut ? cut : operation.author.parameters.parse(cut.ok)
    return { operation: operation.author, parsed }
  }
  async function raw(command: string, params: unknown, todos?: BoundTodoItems) {
    const { operation, parsed } = decode(command, params)
    if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
    const execution = todos === undefined ? scope() : attachTodoItems(scope(), todos)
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
    return rendered.ok
  }
  const run = async (...call: Parameters<typeof raw>) => (await told(() => raw(...call))) as string
  return { implementation, definition, decode, run }
}
const receipt = {
  receipt: {
    operation: 'original-call',
    revision: '4',
    first: 'entry-4',
    last: 'entry-4',
    recovered: true,
    source: { owner: 'session', record: 'log', revision: '4', digest: 'sha256:receipt' },
  },
  item: { id: 'todo-1', text: '  中文原文\n', status: 'completed', createdAt: '2', changedAt: '4' },
} as const
/** What an answer says of a change made before. */
const answered = {
  item: { id: 'todo-1', text: '  中文原文\n', status: 'completed' },
  recovered: true,
}
const cursor = { revision: '4', after: 'todo-1' }
function replying(reply: TodoAuthorReply): BoundTodoItems {
  return {
    add: vi.fn(async () => reply),
    remove: vi.fn(async () => reply),
    markComplete: vi.fn(async () => reply),
    list: vi.fn(async () => reply),
  }
}
it('publishes five wrapped commands and help without a Session binding', async () => {
  const test = fixture()
  expect(test.definition.kind).toBe('commands')
  if (test.definition.kind !== 'commands') throw new Error('commands')
  expect(test.definition.encoding).toBe('wrapped')
  expect(test.definition.commands.map(item => item.name)).toEqual([
    'help',
    'add',
    'remove',
    'mark_complete',
    'list',
  ])
  expect(test.implementation.facts.backgroundAllowed).toBe(false)
  expect(test.implementation.facts.declarations).toMatchObject({
    environment: null,
    inputModalities: ['text'],
    outputModalities: ['text'],
  })
  expect(test.definition.commands.every(item => item.returns.program.kind === 'none')).toBe(true)
  expect(await test.run('help', {})).toBe(`done TodoItems help\n${commandGuide(test.definition)}`)
  const help = await test.run('help', { name: 'list' })
  expect(help).toBe(`done TodoItems help list\n${commandGuide(test.definition, 'list')}`)
  expect(help).toContain('100')
  expect(test.decode('help', { name: 'update' }).parsed).toHaveProperty('failure')
})
it('rejects extra identity parameters and malformed calls before business execution', () => {
  const test = fixture()
  for (const field of ['tenant', 'session', 'principal', 'operation', 'run', 'agent']) {
    for (const [command, params] of [
      ['add', { text: 'work' }],
      ['remove', { item: 'id' }],
      ['mark_complete', { item: 'id' }],
      ['list', {}],
      ['help', {}],
    ] as const) {
      expect(
        test.decode(command, { ...params, [field]: 'forged' }).parsed,
        `${command}.${field}`,
      ).toHaveProperty('failure')
    }
    expect(test.decode('list', {}, { [field]: 'forged' }).parsed).toHaveProperty('failure')
  }
  for (const value of [undefined, '', ' \n\t', 42, '中'.repeat(1366), 'x'.repeat(4097)])
    expect(test.decode('add', { text: value }).parsed).toHaveProperty('failure')
  for (const value of [0, 101, 1.5, '50', null])
    expect(test.decode('list', { limit: value }).parsed).toHaveProperty('failure')
  for (const after of [
    'opaque',
    [],
    {},
    { ...cursor, principal: 'forged' },
    { ...cursor, revision: '' },
  ])
    expect(test.decode('list', { after }).parsed).toHaveProperty('failure')
  const operation = test.decode('add', { text: 'x' }).operation
  expect(
    operation.parameters.parse({
      original: '{"text":"x","text":"y"}',
      effective: '{"text":"x","text":"y"}',
      complete: true,
    }),
  ).toHaveProperty('failure')
  expect(
    operation.parameters.parse({ original: '{"text":', effective: '{"text":', complete: false }),
  ).toMatchObject({ failure: { kind: 'incomplete' } })
})
it('routes exact business arguments and tells each item by its id, text and status, with the cursor of the next page', async () => {
  const test = fixture()
  const todos = replying({ ok: receipt })
  for (const text of ['  中文原文\n', 'x'.repeat(4096), '中'.repeat(1365) + 'x']) {
    expect(JSON.parse(await test.run('add', { text }, todos))).toEqual({ ok: answered })
    expect(todos.add).toHaveBeenLastCalledWith({ text })
  }
  expect(JSON.parse(await test.run('mark_complete', { item: 'todo-1' }, todos))).toEqual({
    ok: answered,
  })
  expect(todos.markComplete).toHaveBeenCalledWith({ item: 'todo-1' })
  const removed = { ...receipt, item: { ...receipt.item, status: 'removed' as const } }
  const deleting = replying({ ok: removed })
  expect(JSON.parse(await test.run('remove', { item: 'todo-1' }, deleting))).toEqual({
    ok: { ...answered, item: { ...answered.item, status: 'removed' } },
  })
  const fresh = replying({ ok: { ...receipt, receipt: { ...receipt.receipt, recovered: false } } })
  expect(JSON.parse(await test.run('add', { text: 'x' }, fresh))).toEqual({
    ok: { item: answered.item },
  })
  expect(deleting.remove).toHaveBeenCalledWith({ item: 'todo-1' })
  const page = { revision: '4', items: [receipt.item], next: cursor }
  const listing = replying({ ok: page })
  expect(JSON.parse(await test.run('list', {}, listing))).toEqual({
    ok: { items: [answered.item], next: cursor },
  })
  expect(listing.list).toHaveBeenLastCalledWith({ after: null, limit: 50 })
  await test.run('list', { after: cursor, limit: 100 }, listing)
  expect(listing.list).toHaveBeenLastCalledWith({ after: cursor, limit: 100 })
  await test.run('list', { after: null, limit: 1 }, listing)
  expect(listing.list).toHaveBeenLastCalledWith({ after: null, limit: 1 })
  const left = [{ session: 'ses_before', count: 3 }]
  expect(JSON.parse(await test.run('list', {}, replying({ ok: { ...page, left } })))).toEqual({
    ok: { items: [answered.item], next: cursor, left },
  })
})
const FROZEN =
  'add did not run: this session is stopped for good, because a tool of it is gone. Sending it again will not help. Instead: tell the person, who can go on in another session.'
it('preserves unknown and all reachable Session failures each with what stopped it and what to do next', async () => {
  const test = fixture()
  const failures: readonly [TodoAuthorFailure, string][] = [
    [
      { kind: 'commit-unknown', operation: 'original-call' },
      'add: whether the change to the list was made is not known. Look with TodoItems list before you send it again.',
    ],
    [
      { kind: 'denied', action: 'addTodo' },
      'add did not run: this session may not use its todo items. Nothing in this call changes that: take another way, or tell the person.',
    ],
    [
      { kind: 'invalid', field: 'after', reason: 'cursor' },
      'add did not run: one thing to correct. after: cursor.',
    ],
    [
      { kind: 'conflict', operation: 'original-call' },
      'add changed nothing: the list changed at the same moment. Read it again with TodoItems list, then decide.',
    ],
    [
      { kind: 'changed', revision: '5' },
      'add changed nothing: the list changed since the page before. Read it again with TodoItems list without after, then decide.',
    ],
    [
      { kind: 'todo-not-found', item: 'todo-1' },
      'add did not run: one thing to correct. item: no item of the list has this id; TodoItems list shows them; you gave "todo-1".',
    ],
    [
      { kind: 'unavailable', owner: 'session', diagnostic: 'offline' },
      'add broke inside: the list could not be reached: offline. This is a fault of the tool, not of your call. Whether part of it was done is not known: check before you send it again.',
    ],
    [
      { kind: 'quarantined', diagnostic: 'bad-log' },
      'add did not run: the record of this session is damaged, and its list cannot be used. Sending it again will not help. Instead: tell the person, who can go on in another session.',
    ],
    [
      { kind: 'archived' },
      'add did not run: this session is archived, and its list does not change any more. Sending it again will not help.',
    ],
    [
      { kind: 'not-ready' },
      'add did not run: the session is still being opened. Nothing was done; send the same call again.',
    ],
    [{ kind: 'frozen', verdict: null }, FROZEN],
    [
      { kind: 'frozen', verdict: { cause: 'tool-shape-lost', evidence: receipt.receipt.source } },
      FROZEN,
    ],
  ]
  for (const [failure, text] of failures) {
    const todos = replying({ failure })
    expect(await test.run('add', { text: 'work' }, todos)).toBe(text)
    expect(todos.add).toHaveBeenCalledTimes(1)
    expect(todos.list).not.toHaveBeenCalled()
  }
  expect(await test.run('list', {})).toBe(
    'list broke inside: the list cannot be reached from this call. This is a fault of the tool, not of your call. Nothing was done.',
  )
})
const FEWER =
  'list did not run: one thing to correct. limit: a page of so many items is larger than one result may be; ask for fewer; you gave 100.'
it('gives a full page of 100 items in many bytes, and asks for fewer when a page is too large, never cut JSON', async () => {
  const test = fixture()
  const page: TodoAuthorPage = {
    revision: '4',
    items: Array.from({ length: 100 }, (_, id) => ({
      ...receipt.item,
      id: `todo-${id}`,
      text: '中'.repeat(1365) + 'x',
    })),
    next: cursor,
  }
  const large = await test.run('list', { limit: 100 }, replying({ ok: page }))
  const items = page.items.map(({ id, text, status }) => ({ id, text, status }))
  expect(JSON.parse(large)).toEqual({ ok: { items, next: cursor } })
  expect(new TextEncoder().encode(large).byteLength).toBeLessThanOrEqual(1048576)
  expect(await fixture(256).run('list', { limit: 100 }, replying({ ok: page }))).toBe(FEWER)
  expect(await fixture(256).run('add', { text: 'w' }, replying({ ok: receipt }))).toBe(
    'add ran to its end and its effects stand, but its result cannot be given: its receipt is larger than one result may be. Do not send it again; read it with TodoItems list.',
  )
})
it('asks for fewer items when control characters make the JSON of a page too large', async () => {
  const test = fixture()
  const page: TodoAuthorPage = {
    revision: '4',
    items: Array.from({ length: 100 }, (_, id) => ({
      ...receipt.item,
      id: `todo-${id}`,
      text: '\u0001'.repeat(4096),
    })),
    next: cursor,
  }
  expect(await test.run('list', { limit: 100 }, replying({ ok: page }))).toBe(FEWER)
})
it('requires only positive safe resultMaxBytes and checks strict UTF-8 output', () => {
  for (const config of [
    {},
    { resultMaxBytes: 0 },
    { resultMaxBytes: -1 },
    { resultMaxBytes: 1.5 },
    { resultMaxBytes: Number.MAX_SAFE_INTEGER + 1 },
    { resultMaxBytes: 1024, session: 'forged' },
  ])
    expect(createTodoItemsAuthor(json(config))).toHaveProperty('failure')
  expect(createTodoItemsAuthor(json({ resultMaxBytes: 1 }))).toHaveProperty('ok')
  expect(todoItemsToolModule.createAuthor(json({ resultMaxBytes: 1048576 }))).toHaveProperty('ok')
  const operation = fixture().decode('list', {}).operation
  expect(operation.codec.encode(42)).toHaveProperty('failure.reason', 'text-required')
  expect(operation.codec.decode(new Uint8Array([0xc3, 0x28]))).toHaveProperty(
    'failure.reason',
    'invalid-utf8',
  )
  expect(operation.output.check({ arguments: {}, value: 42 })).toHaveProperty('failure')
})

it('clears Todo before failing cleanup and preserves one rejected finish promise', async () => {
  const original = scope()
  const error = new Error('cleanup failure')
  let repeat: ReturnType<typeof original.finish> | undefined
  const finish = vi.fn(() => {
    expect(todoItemsOf(attached.context)).toBeUndefined()
    repeat = attached.finish('failed')
    throw error
  })
  const attached = attachTodoItems({ ...original, finish }, bound())
  const first = attached.finish('returned')
  expect(repeat).toBe(first)
  expect(attached.finish('failed')).toBe(first)
  await expect(first).rejects.toBe(error)
  expect(finish).toHaveBeenCalledTimes(1)
  await original.finish('failed')
})
