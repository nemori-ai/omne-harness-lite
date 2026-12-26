import { describe, expect, it, vi } from 'vitest'
import { createIndependentToolScope } from '@omne-harness/tool'
import { readJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  ToolCallError,
  callFailureText,
  commandArguments,
  commandGuide,
  deriveDefinition,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import { fold, type UsageFact } from '@omne-harness/usage-contract'
import {
  attachUsage,
  createUsageAuthor,
  usageOf,
  usageToolModule,
  type BoundUsage,
  type UsageToolFailure,
} from '@omne-harness/usage-tools'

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
const json = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 65536,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 16,
    maxStringLength: 4096,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

function fixture(maximum = 65536) {
  const created = createUsageAuthor(json({ resultMaxBytes: maximum }))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const registration = readToolRegistration(created.ok)
  if (registration?.kind !== 'commands') throw new Error('commands')
  const operations = registration.operations
  const definition = deriveDefinition(
    {
      asset: { name: 'Usage', adoption: usageToolModule.executor },
      requiredCapabilities: [],
    },
    created.ok.facts,
  )
  function decode(command: string, params: unknown) {
    const operation = operations.find(([name]) => name === command)?.[1]
    if (operation === undefined || operation.author.kind !== 'ordinary') throw new Error('ordinary')
    const text = JSON.stringify({ command, params })
    const cut = commandArguments(definition, command, {
      original: text,
      effective: text,
      complete: true,
    })
    return {
      operation: operation.author,
      parsed: 'failure' in cut ? cut : operation.author.parameters.parse(cut.ok),
    }
  }
  async function run(command: string, params: unknown, usage?: BoundUsage) {
    const { operation, parsed } = decode(command, params)
    if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
    const execution = usage === undefined ? scope() : attachUsage(scope(), usage)
    let value: unknown
    try {
      value = await operation.executor.execute(parsed.ok, null, execution.context)
    } catch (error) {
      if (error instanceof ToolCallError) return callFailureText('it', error.failure)
      throw error
    }
    const checked = operation.output.check({ arguments: parsed.ok, value: value as never })
    if ('failure' in checked) throw new Error(JSON.stringify(checked.failure))
    return String(checked.ok)
  }
  return { definition, decode, run }
}

const READ = {
  session: 'ses_a',
  from: '1970-01-01T00:00:00.000Z',
  to: '2026-12-19T08:00:00.001Z',
}
/** One model request with a known cost and one tool call with nothing payable. */
const FACTS: readonly UsageFact[] = [
  {
    source: 'model',
    subject: { kind: 'model_call', id: 'call-1' },
    unit: 'dispatch-1',
    at: '2026-12-19T07:00:00.000Z',
    consumer: { owner: '@omne-harness/agent', work: 'exec-1/turn-1', purpose: 'main' } as never,
    labels: { model: 'gpt-6.2-sol', provider: 'OpenAI', profile: 'default', tool: null },
    outcome: 'completed',
    cause: null,
    usage: [
      { name: 'input', state: 'known', lexeme: '1200', unit: 'token' },
      { name: 'output', state: 'known', lexeme: '300', unit: 'token' },
    ] as never,
    cost: { state: 'known', lexeme: '0.0123', unit: 'USD' },
    durations: { toResponse: 400, toFirstContent: 500, total: 2000, generation: 1500 },
    connectRetries: 0,
    window: null,
    accounted: true,
  },
  {
    source: 'tool',
    subject: { kind: 'tool_execution', id: 'tool-1' },
    unit: 'tool-1',
    at: '2026-12-19T07:00:03.000Z',
    consumer: { owner: '@omne-harness/agent', work: 'exec-1/turn-1', purpose: 'tool' } as never,
    labels: { model: null, provider: null, profile: null, tool: 'Files' },
    outcome: 'completed',
    cause: null,
    usage: [],
    cost: null,
    durations: { toResponse: null, toFirstContent: null, total: 12, generation: null },
    connectRetries: 0,
    window: null,
    accounted: true,
  },
]
const RESULT = fold(
  FACTS,
  {
    scope: { kind: 'session', session: 'ses_a' },
    range: { from: READ.from, to: READ.to },
    zone: 'UTC',
    bucket: 'none',
    groupBy: ['model'],
    edges: [{ start: Date.parse(READ.from), end: Date.parse(READ.to) }],
  },
  { sources: ['model', 'tool'], undated: 0 },
)

const failing = (failure: UsageToolFailure) => async () => ({ failure })
function reads(overrides: Partial<Record<keyof BoundUsage, unknown>> = {}) {
  const calls = {
    query: vi.fn(async () => ({ ok: { ...READ, result: RESULT } })),
    records: vi.fn(async () => ({ ok: { ...READ, page: { entries: FACTS, next: 'ur1.next' } } })),
    ...overrides,
  }
  return { usage: calls as unknown as BoundUsage, calls }
}

describe('the Usage declaration', () => {
  it('is one wrapped declaration with help and two reads, without a tenant or principal field', async () => {
    const test = fixture()
    expect(judgeToolDefinition(test.definition)).toHaveProperty('ok')
    if (test.definition.kind !== 'commands') throw new Error('commands')
    expect(test.definition.encoding).toBe('wrapped')
    expect(test.definition.commands.map(item => item.name)).toEqual(['help', 'query', 'records'])
    const declared = JSON.stringify(test.definition)
    for (const field of ['tenant', 'principal', 'organization', 'account'])
      expect(declared).not.toContain(`"${field}"`)
    const help = await test.run('help', {})
    expect(help).toBe(`done Usage help\n${commandGuide(test.definition)}`)
    expect(help).toContain(
      'query {session?, from?, to?, zone?, bucket?=none|hour|day|week|month, group_by?}',
    )
    expect(help).toContain('records {session?, from?, to?, cursor?, limit?}')
    expect(await test.run('help', { name: 'query' })).toContain(
      'session: A session id. The session this call runs in when omitted.',
    )
  })

  it.each([
    ['query', { tenant: 'other' }],
    ['query', { scope: 'tenant' }],
    ['query', { session: '' }],
    ['query', { from: 'yesterday' }],
    ['query', { bucket: 'minute', from: '2026-12-18T00:00:00Z' }],
    ['query', { bucket: 'day' }],
    ['query', { group_by: ['source', 'model', 'tool'] }],
    ['records', { limit: 0 }],
    ['records', { limit: 101 }],
    ['records', { cursor: '' }],
    ['help', { name: 'occupancy' }],
  ])('refuses %s %j before anything is read', (command, params) => {
    expect(fixture().decode(command, params).parsed).toMatchObject({
      failure: { kind: 'invalid', reason: expect.any(String) },
    })
  })

  it('refuses a construction other than a result bound of at least 1024 bytes', () => {
    for (const construction of [{}, { resultMaxBytes: 512 }, { resultMaxBytes: 4096, extra: 1 }])
      expect(createUsageAuthor(json(construction))).toHaveProperty('failure')
  })
})

describe('the Usage reads', () => {
  it('sums the calling session by model when nothing is named, and says what was read', async () => {
    const { usage, calls } = reads()
    const text = await fixture().run('query', {}, usage)
    expect(calls.query).toHaveBeenCalledWith({
      session: null,
      from: null,
      to: null,
      zone: 'UTC',
      bucket: 'none',
      groupBy: ['model'],
    })
    const [head, body] = text.split('\n')
    expect(head).toBe(
      'done Usage query session=ses_a from=1970-01-01T00:00:00.000Z to=2026-12-19T08:00:00.001Z',
    )
    const result = JSON.parse(body!)
    expect(result).toEqual(JSON.parse(JSON.stringify(RESULT)))
    expect(result.total.cost).toEqual({ sums: [{ unit: 'USD', known: '0.0123' }], unknown: 0 })
    expect(result.groups.map((cell: { key: unknown }) => cell.key)).toEqual(
      expect.arrayContaining([['gpt-6.2-sol'], [null]]),
    )
    expect(result.coverage.sources).toEqual(['model', 'tool'])
  })

  it('passes a named session, range, zone, bucket and grouping as given', async () => {
    const { usage, calls } = reads()
    const asked = {
      session: 'ses_child',
      from: '2026-12-18T00:00:00+08:00',
      to: '2026-12-19T00:00:00+08:00',
      zone: 'Asia/Shanghai',
      bucket: 'hour',
      group_by: ['source', 'purpose'],
    }
    await fixture().run('query', asked, usage)
    expect(calls.query).toHaveBeenCalledWith({
      session: 'ses_child',
      from: asked.from,
      to: asked.to,
      zone: 'Asia/Shanghai',
      bucket: 'hour',
      groupBy: ['source', 'purpose'],
    })
  })

  it('lists the records a page at a time, with the cursor of the next page', async () => {
    const { usage, calls } = reads()
    const text = await fixture().run('records', {}, usage)
    expect(calls.records).toHaveBeenCalledWith({
      session: null,
      from: null,
      to: null,
      cursor: null,
      limit: 50,
    })
    const [head, body] = text.split('\n')
    expect(head).toBe(
      'done Usage records session=ses_a from=1970-01-01T00:00:00.000Z to=2026-12-19T08:00:00.001Z entries=2 next=ur1.next',
    )
    expect(JSON.parse(body!)).toEqual(JSON.parse(JSON.stringify(FACTS)))
    await fixture().run('records', { session: 'ses_b', cursor: 'ur1.next', limit: 5 }, usage)
    expect(calls.records).toHaveBeenLastCalledWith({
      session: 'ses_b',
      from: null,
      to: null,
      cursor: 'ur1.next',
      limit: 5,
    })
    const last = reads({
      records: async () => ({ ok: { ...READ, page: { entries: [], next: null } } }),
    })
    expect(await fixture().run('records', {}, last.usage)).toMatch(/ entries=0 next=none\n\[\]$/)
  })

  it.each([
    [
      { kind: 'not-found' },
      'it did not run: one thing to correct. session: there is no such session; with Sessions among your tools, list gives them; you gave "ses_x".',
    ],
    [
      { kind: 'denied' },
      'it did not run: this session may not read usage. Nothing in this call changes that: take another way, or tell the person.',
    ],
    [
      { kind: 'invalid', field: 'from', reason: 'instant' },
      'it did not run: one thing to correct. from: instant.',
    ],
    [
      { kind: 'too-large', limit: 'buckets' },
      'it did not run: the read passes the limit of buckets. Sending it again will not help. Instead: give a shorter range or a coarser bucket.',
    ],
    [
      { kind: 'unavailable', diagnostic: 'source model: the producer answered unavailable' },
      'it broke inside: the usage cannot be read now (source model: the producer answered unavailable), which does not mean nothing was used. This is a fault of the tool, not of your call. Nothing was done.',
    ],
  ] as const)('says the failure %j and gives no numbers', async (failure, line) => {
    const { usage } = reads({ query: failing(failure), records: failing(failure) })
    expect(await fixture().run('query', { session: 'ses_x' }, usage)).toBe(line)
    expect(await fixture().run('records', { session: 'ses_x' }, usage)).toBe(line)
  })

  it('says it is no fault of the call when the calling session is not found', async () => {
    const { usage } = reads({ query: failing({ kind: 'not-found' }) })
    expect(await fixture().run('query', {}, usage)).toBe(
      'it broke inside: this session itself is not found. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })

  it('says so when no reads are attached, and detaches them when the call finishes', async () => {
    expect(await fixture().run('query', {})).toBe(
      'it did not run: usage is not set up for this session. Sending it again will not help. Instead: go on without it, and tell the person.',
    )
    const { usage } = reads()
    const attached = attachUsage(scope(), usage)
    expect(usageOf(attached.context)).toBe(usage)
    await attached.finish({ kind: 'completed' } as never)
    expect(usageOf(attached.context)).toBeUndefined()
  })

  it('fails, never gives a cut result, when the answer passes the bound', async () => {
    const { usage } = reads()
    const text = await fixture(1024).run('records', {}, usage)
    expect(text).toMatch(
      /^it did not run: the answer has \d+ bytes, and one result holds 1024\. .* or ask for fewer records\.$/u,
    )
    expect(text).not.toContain('dispatch-1')
  })
})
