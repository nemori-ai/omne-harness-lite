import { ordinaryReturnFixture } from '@omne-harness/tool-contract/testing'
import { it, expect } from 'vitest'
import { judgeBlockIdentity } from '@omne-harness/content-block'
import { judgeMessage } from '@omne-harness/message'
import { declareTools, project, coverageSchema } from '@omne-harness/request-context-contract'
import type { ToolAdoption } from '@omne-harness/request-context-contract'
import { createMemoryHistorySource } from '@omne-harness/request-context-contract/testing'
import {
  fixture,
  row,
  text,
  scope,
  epoch,
  adoption,
  evidence,
  target,
  upper,
  assemble,
  adoptedOf,
  operationsFor,
  rowWith,
  message,
  must,
} from './fixtures.js'
import { decodeEpochId } from '@omne-harness/request-context-contract'
it('resident known-unavailable declarations retain definition; nonresidents remain meta-tool data', () => {
  const definition = {
    kind: 'function' as const,
    name: 'lookup',
    description: 'lookup',
    adoption,
    requiredCapabilities: [],
    backgroundAllowed: false,
    programmable: true,
    declarations: {
      adoption,
      environment: null,
      attachments: [],
      inputModalities: [],
      outputModalities: [],
      settings: null,
    },
    parameters: {
      schema: { kind: 'object' as const, entries: [] },
      vocabulary: adoption,
      descriptions: [],
    },
    returns: ordinaryReturnFixture(adoption),
  }
  const available: ToolAdoption = {
    resident: true,
    availability: {
      kind: 'available',
      definition,
      executor: adoption,
      layer: { kind: 'official' },
    },
    binding: adoption,
  }
  const unavailable: ToolAdoption = {
    ...available,
    availability: { kind: 'known-unavailable', definition, reason: 'offline' },
  }
  expect(declareTools([available])).toEqual(declareTools([unavailable]))
  expect(declareTools([{ ...available, resident: false }]).direct).toEqual([])
  expect(declareTools([available]).programmatic).toHaveLength(1)
  const changedBody: ToolAdoption = {
    ...available,
    availability: {
      ...available.availability,
      definition: { ...definition, returns: { ...definition.returns, body: { kind: 'none' } } },
    },
  }
  expect(declareTools([changedBody]).digest).not.toBe(declareTools([available]).digest)
  expect(declareTools([changedBody]).direct[0]?.description).toContain('Model body: none')
  expect(
    declareTools([
      {
        ...available,
        availability: {
          ...available.availability,
          definition: { ...definition, programmable: false },
        },
      },
    ]).programmatic,
  ).toEqual([])
  expect(declareTools([available])).toMatchObject({
    direct: [
      {
        name: 'lookup',
        description: 'lookup\n\nReturns fixture-value@1. Model body: text.',
        argumentsSchema: definition.parameters.schema,
      },
    ],
    routes: [{ declared: 'lookup', selection: { kind: 'none' } }],
  })
  const files = {
    ...definition,
    name: 'Files',
    description: 'Read and write files.',
    kind: 'commands' as const,
    encoding: 'wrapped' as const,
    commands: ['read', 'write'].map(name => ({
      name,
      summary: `${name} a file.`,
      parameters: { kind: 'declared' as const, value: definition.parameters },
      returns: definition.returns,
    })),
  }
  const declared = declareTools([
    { ...available, availability: { ...available.availability, definition: files } },
  ])
  expect(declared.direct.map(item => item.name)).toEqual(['Files'])
  expect(declared.programmatic).toEqual(declared.direct)
  expect(declared.direct[0]?.description).toBe(
    'Read and write files.\n\nCall with {"command": <name>, "params": {…fields}}. In signatures, ? marks an optional field and a|b lists the allowed values.\nread {} - read a file. Returns fixture-value@1. Model body: text.\nwrite {} - write a file. Returns fixture-value@1. Model body: text.',
  )
  expect(JSON.stringify(declared.direct[0]?.argumentsSchema)).toContain(
    '{"key":"enum","value":{"kind":"array","items":[{"kind":"string","value":"read"},{"kind":"string","value":"write"}]}}',
  )
  expect(declared.routes).toEqual([
    {
      declared: 'Files',
      tool: adoption,
      binding: adoption,
      selection: { kind: 'argument', encoding: 'wrapped', commands: ['read', 'write'] },
    },
  ])
})

it('TL-75 no declaration says what a program can call: a program executor declares itself alone, whatever tools are resident', () => {
  const base = {
    kind: 'function' as const,
    description: 'reads one thing',
    adoption,
    requiredCapabilities: [] as string[],
    backgroundAllowed: false,
    programmable: true,
    program: { kind: 'open' as const, unless: [] },
    declarations: {
      adoption,
      environment: null,
      attachments: [],
      inputModalities: [],
      outputModalities: [],
      settings: null,
    },
    parameters: {
      schema: { kind: 'object' as const, entries: [] },
      vocabulary: adoption,
      descriptions: [],
    },
    returns: ordinaryReturnFixture(adoption),
  }
  const adopted = (name: string, more: object = {}, resident = true): ToolAdoption => ({
    resident,
    availability: {
      kind: 'available',
      definition: { ...base, name, ...more } as never,
      executor: adoption,
      layer: { kind: 'official' },
    },
    binding: adoption,
  })
  const runner = adopted('Runner', {
    description: 'runs programs',
    programmable: false,
    program: undefined,
    requiredCapabilities: ['program.run'],
  })
  const described = (tools: readonly ToolAdoption[], name: string) =>
    declareTools(tools).direct.find(tool => tool.name === name)?.description ?? ''
  const all = [
    runner,
    adopted('Lookup'),
    adopted('Away', {}, false),
    adopted('Plain', { programmable: false }),
  ]
  const alone = described([runner], 'Runner')
  expect(alone.startsWith('runs programs\n\nReturns ')).toBe(true)
  expect(described(all, 'Runner')).toBe(alone)
  expect(described([...all, adopted('More')], 'Runner')).toBe(alone)
  for (const tool of declareTools(all).direct) {
    expect(tool.description).not.toContain('declare ')
    expect(tool.description).not.toContain('Program')
  }
})
it('projection preserves reasoning payload, rewrites at indices and removes dangling pairs', () => {
  const stateIdentity = judgeBlockIdentity({
    id: 'state',
    visibility: { toModel: true, toHuman: false },
  })
  if ('rejected' in stateIdentity) throw new Error('Fixture')
  const msg = judgeMessage({
    role: 'assistant',
    id: row().message.id,
    blocks: [
      { ...text('private', 'private'), visibility: { toModel: false, toHuman: true } },
      text('public', 'public'),
      {
        kind: 'reasoning_state',
        ...stateIdentity.ok,
        payload: 'opaque-state',
        pairs: ['private', 'public'],
      },
    ],
    replay: { scope: 's', format: 'f', at: [2] },
  })
  if ('rejected' in msg) throw new Error(msg.rejected)
  const result = project([rowWith(0, msg.ok)], epoch).messages[0]?.message
  expect(result?.role).toBe('assistant')
  if (result?.role === 'assistant') {
    expect(result.replay?.at).toEqual([1])
    expect(result.blocks[1]).toMatchObject({
      kind: 'reasoning_state',
      pairs: ['public'],
      payload: 'opaque-state',
    })
  }
})
it('pagination retains the identical evidence and never concatenates old epoch pages', async () => {
  const f = fixture()
  const seen: unknown[] = []
  const history: typeof f.ports.history = {
    ...f.ports.history,
    async read({ evidence: e, cursor }) {
      seen.push(e)
      return {
        kind: 'page' as const,
        page: {
          rows: [row(cursor === null ? 0 : 1)],
          next: cursor === null ? { evidence: e, after: row(0).seq } : null,
        },
      }
    },
  }
  const result = await assemble(
    { ...f.input, history: { ...f.input.history, upper: upper(1) } },
    { ...f.ports, history },
    f.policies,
  )
  expect(result.kind).toBe('candidate-before-extension')
  expect(seen).toHaveLength(2)
  expect(seen[0]).toBe(seen[1])
})
it('new prompt and existing-layer extension immediately record prefix break reasons', async () => {
  const f = fixture()
  const initial = await assemble(f.input, f.ports, f.policies)
  if (initial.kind !== 'candidate-before-extension') throw new Error(initial.kind)
  const changed = await assemble(
    {
      ...f.input,
      adopted: adoptedOf(initial.candidate),
      promptContributions: {
        digest: 'changed',
        generation: null,
        contributions: [
          {
            kind: 'section',
            name: 's',
            scope: null,
            source: adoption,
            revision: '2',
            order: '1',
            uses: [],
            template: 'new requirement',
          },
        ],
      },
    },
    f.ports,
    f.policies,
  )
  expect(changed.kind).toBe('candidate-before-extension')
  if (changed.kind === 'candidate-before-extension')
    expect(changed.candidate.coverage.prefixBreak).toBe('system-prompt-changed')
  const extension = await assemble(
    {
      ...f.input,
      adopted: adoptedOf(initial.candidate),
      alterations: [{ evidence, touches: 'existing-layers' }],
      beforeModelCall: [],
    },
    f.ports,
    f.policies,
  )
  expect(extension.kind).toBe('candidate-fixable')
  if (extension.kind === 'candidate-fixable')
    expect(extension.candidate.coverage.prefixBreak).toBe('extension-altered')
})

it('coverage schema preserves complete evidence and rejects missing input facts', async () => {
  const f = fixture()
  const result = await assemble(f.input, f.ports, f.policies)
  if (result.kind !== 'candidate-before-extension') throw new Error(result.kind)
  expect(coverageSchema['~standard'].validate(result.candidate.coverage)).toHaveProperty('value')
  expect(
    coverageSchema['~standard'].validate({
      ...result.candidate.coverage,
      inputs: { batch: 'batch:1', saved: {} },
    }),
  ).toHaveProperty('issues')
})
it('history chained digest changes all later prefixes when an earlier row changes', async () => {
  const f = fixture()
  const data = {
    scope,
    tenant: f.input.identity.access.tenant,
    epochs: [{ epoch, rows: [row(0), row(1)], entries: [], open: [] }],
  }
  const source = createMemoryHistorySource<string>(data),
    changed = createMemoryHistorySource<string>({
      ...data,
      epochs: [
        {
          ...data.epochs[0],
          epoch,
          entries: [],
          open: [],
          rows: [
            rowWith(0, { ...message('hello', '0'.padStart(22, 'a')), blocks: [text('changed')] }),
            row(1),
          ],
        },
      ],
    })
  const access = f.input.identity.access
  const evidenceOf = { target, epoch, upper: upper(1) }
  const a = await source.read({ access, evidence: evidenceOf, cursor: null, budgetBytes: 1000 }),
    b = await changed.read({ access, evidence: evidenceOf, cursor: null, budgetBytes: 1000 })
  if (a.kind !== 'page' || b.kind !== 'page') throw new Error('No pages')
  expect(a.page.rows[0]?.prefixDigest).not.toBe(b.page.rows[0]?.prefixDigest)
  expect(a.page.rows[1]?.prefixDigest).not.toBe(b.page.rows[1]?.prefixDigest)
})

it('headroom and fractional token margins are conservative and exact', async () => {
  const f = fixture()
  const b = f.budget('1.1')
  const ports = {
    ...f.ports,
    meter: {
      ...f.ports.meter,
      measure: async () => ({
        ok: {
          ...b,
          checks: b.checks.map(c => ({
            ...c,
            measurement: {
              kind: 'estimate' as const,
              amount: '999.1',
              margin: '0.01',
              method: adoption,
              marginSource: adoption,
            },
            limit: '999',
          })),
        },
      }),
    },
  }
  expect(await assemble(f.input, ports, f.policies)).toMatchObject({
    kind: 'cannot-fit',
    reason: 'fixed-part-over-limit',
  })
})
it('an adopted same-candidate contradictory retry is invalid', async () => {
  const f = fixture()
  const first = await assemble(f.input, f.ports, f.policies)
  if (first.kind !== 'candidate-before-extension') throw new Error(first.kind)
  const result = await assemble(
    {
      ...f.input,
      adopted: adoptedOf(first.candidate),
      conditions: { ...f.input.conditions, revision: '2' },
      previous: {
        candidate: f.input.identity.candidate,
        enteredCompaction: false,
        carried: first.candidate,
      },
    },
    f.ports,
    f.policies,
  )
  expect(result).toMatchObject({ kind: 'invalid', reason: 'contradictory-retry' })
})
it('carried rows are reused only for the same principal key', async () => {
  const f = fixture()
  const first = await assemble(f.input, f.ports, f.policies)
  if (first.kind !== 'candidate-before-extension') throw new Error(first.kind)
  const before = f.counts().reads
  await assemble(
    {
      ...f.input,
      identity: { ...f.input.identity, access: { ...f.input.identity.access, principal: 'other' } },
      previous: {
        candidate: f.input.identity.candidate,
        enteredCompaction: false,
        carried: first.candidate,
      },
    },
    f.ports,
    f.policies,
  )
  expect(f.counts().reads).toBe(before + 1)
})
it('a principal the binding cannot key is unavailable, never a shared identity', async () => {
  const f = fixture()
  const principal: { self?: object } = {}
  principal.self = principal
  const operations = operationsFor(
    f.input,
    f.ports,
    f.policies,
  ) as unknown as import('@omne-harness/request-context-contract').AssemblyOperations<object>
  const result = await operations.assemble({
    ...f.input.identity,
    access: { tenant: f.input.identity.access.tenant, principal },
  })
  expect(result).toMatchObject({ kind: 'unavailable', owner: 'principal-binding' })
  expect(f.counts().reads).toBe(0)
})

async function chainIn(
  f: ReturnType<typeof fixture>,
  input: Partial<ReturnType<typeof fixture>['input']>,
  ports = f.ports,
) {
  const result = await assemble({ ...f.input, ...input }, ports, f.policies)
  if (result.kind !== 'candidate-before-extension' && result.kind !== 'candidate-fixable')
    throw new Error(result.kind)
  const { followUp, change, continues } = result.candidate.assembled
  return { reason: result.candidate.coverage.prefixBreak, followUp, change, continues }
}

/** A history read that answers one row whatever epoch it is asked for. */
function anyEpochOf(f: ReturnType<typeof fixture>): ReturnType<typeof fixture>['ports'] {
  const history = {
    ...f.ports.history,
    async read() {
      return { kind: 'page' as const, page: { rows: [row(0)], next: null } }
    },
  }
  return { ...f.ports, history }
}

it('tells Model why a request does not begin with the one before it, and which call it continues', async () => {
  const f = fixture()
  const initial = await assemble(f.input, f.ports, f.policies)
  if (initial.kind !== 'candidate-before-extension') throw new Error(initial.kind)
  const adopted = adoptedOf(initial.candidate)
  const chainOf = (input: Partial<typeof f.input>, ports = f.ports) =>
    chainIn(f, { adopted, ...input }, ports)
  expect(initial.candidate.assembled).toMatchObject({
    followUp: 'expected',
    change: 'none',
    continues: null,
  })
  expect(await chainOf({})).toEqual({
    reason: 'unchanged',
    followUp: 'expected',
    change: 'none',
    continues: adopted.call.call,
  })
  // A withdrawal gives the history a new epoch with no compaction behind it.
  const later = must(decodeEpochId('epoch:2'))
  const withdrawn = { history: { ...f.input.history, epoch: later } }
  expect(await chainOf(withdrawn, anyEpochOf(f))).toEqual({
    reason: 'content-withdrawn',
    followUp: 'expected',
    change: 'withdrawn',
    continues: adopted.call.call,
  })
  // A new epoch that begins with a summary the adopted request did not have is a compaction.
  const summary = rowWith(0, {
    role: 'compaction',
    id: row(0).message.id,
    blocks: [text('summary', 'summary')],
    covers: { from: row(0).entry, to: row(0).entry },
    retained: [],
    derivation: evidence,
  } as never)
  const compacted = {
    ...f.ports,
    history: {
      ...f.ports.history,
      async read() {
        return { kind: 'page' as const, page: { rows: [summary], next: null } }
      },
    },
  }
  expect(await chainOf(withdrawn, compacted)).toMatchObject({
    reason: 'compaction',
    change: 'compaction',
    continues: adopted.call.call,
  })
  const otherModel = {
    ...adopted,
    coverage: {
      ...adopted.coverage,
      model: { ...adopted.coverage.model, recipient: 'elsewhere/other' },
    },
  }
  expect(await chainOf({ adopted: otherModel })).toEqual({
    reason: 'model-changed',
    followUp: 'expected',
    change: 'none',
    continues: null,
  })
  const bothChanged = {
    ...adopted,
    coverage: {
      ...adopted.coverage,
      prompt: { ...adopted.coverage.prompt, digest: 'other-prompt' },
      tools: { ...adopted.coverage.tools, digest: 'other-tools' },
    },
  }
  // The tool declarations come first on the wire: a change there is the earliest.
  expect(await chainOf({ adopted: bothChanged })).toMatchObject({
    reason: 'tool-set-changed',
    change: 'tool-set',
  })
  expect(await chainOf({ identity: { ...f.input.identity, purpose: 'extension' } })).toMatchObject({
    followUp: 'none',
  })
})

it('continues the call a fork took over: the new epoch of the fork is no withdrawal, a layer it changed is named', async () => {
  const f = fixture()
  const initial = await assemble(f.input, f.ports, f.policies)
  if (initial.kind !== 'candidate-before-extension') throw new Error(initial.kind)
  const parent = adoptedOf(initial.candidate)
  const inherited = { ...parent, inherited: true as const }
  const child = { history: { ...f.input.history, epoch: must(decodeEpochId('epoch:2')) } }
  expect(await chainIn(f, { ...child, adopted: inherited }, anyEpochOf(f))).toEqual({
    reason: 'unchanged',
    followUp: 'expected',
    change: 'none',
    continues: parent.call.call,
  })
  const otherPrompt = {
    ...inherited,
    coverage: {
      ...parent.coverage,
      prompt: { ...parent.coverage.prompt, digest: 'parent-prompt' },
    },
  }
  expect(await chainIn(f, { ...child, adopted: otherPrompt }, anyEpochOf(f))).toEqual({
    reason: 'system-prompt-changed',
    followUp: 'expected',
    change: 'system-prompt',
    continues: parent.call.call,
  })
})
