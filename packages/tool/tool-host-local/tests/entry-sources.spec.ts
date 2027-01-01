import { describe, expect, it } from 'vitest'
import type { ContentBlock } from '@omne-harness/content-block'
import { readJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import type {
  Access,
  FixedToolRequest,
  ToolCallId,
  ToolConsumerProfile,
} from '@omne-harness/tool-contract'
import type {
  ToolEntrySource,
  ToolExecutionContext,
  ToolSourceEntry,
  ToolSourceListing,
} from '@omne-harness/tool-contract/provider'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { markProgramCall } from '@omne-harness/tool-contract/provider'
import {
  createMemoryToolEntrySource,
  testingSourceEntry,
} from '@omne-harness/tool-contract/testing'
import {
  createLocalToolCatalog,
  type LocalToolAvailabilitySource,
  type LocalToolCatalogView,
  type LocalToolCatalogViewSource,
} from '@omne-harness/tool-host-local'
import {
  DEFAULT_ENTRY_SOURCE_POLICY,
  createLocalEntrySources,
  noteCallFacts,
} from '../src/entry-sources.ts'
import {
  accessOf,
  authorityFor,
  fiberedRegistry,
  officialLayer,
  register,
  scriptedVerifier,
  tenantA,
  tenantB,
} from './binding-values.ts'
import { catalogSearch, catalogView } from './catalog-view-fixture.ts'

type Source = ToolEntrySource<string, ContentBlock>

const evidence = (record: string) => ({
  owner: 'test',
  record,
  revision: '1',
  digest: `sha256:${record}`,
})
const consumer: ToolConsumerProfile = {
  capabilities: evidence('capabilities'),
  conversion: null,
  attachmentAccess: evidence('attachments'),
}
const allowing: LocalToolAvailabilitySource<string> = {
  judge: () =>
    Promise.resolve(
      succeed({
        qualification: 'allowed',
        dependencies: [],
        inputCompatible: true,
        outputCompatible: true,
        attachmentsReadable: true,
        productsStorable: true,
      }),
    ),
}

const asA = accessOf(tenantA)
const asB = accessOf(tenantB)
const sameTenant = (left: Access<string>, right: Access<string>) =>
  JSON.stringify(left.tenant) === JSON.stringify(right.tenant)

const result = (text: string) => ({
  content: [
    {
      kind: 'text' as const,
      id: 'probe.result',
      visibility: { toHuman: true, toModel: true },
      text,
    },
  ],
  data: { kind: 'none' as const },
  original: { kind: 'none' as const },
  attachments: [],
})

function probe(
  listing: (access: Access<string>) => ToolSourceListing | Promise<ToolSourceListing>,
) {
  return createMemoryToolEntrySource<string, ContentBlock>({
    prefix: 'probe__',
    listing,
    execute: call => Promise.resolve(result(`${call.name} ${call.command}`) as never),
  })
}

const alpha = testingSourceEntry({
  name: 'probe__alpha',
  category: 'probe',
  commands: ['run', 'stop'],
})
const beta = testingSourceEntry({
  name: 'probe__beta',
  category: 'probe',
  unavailable: 'the connection is closed',
})
const toA = (listing: ToolSourceListing) => (access: Access<string>) =>
  sameTenant(access, asA) ? listing : { entries: [], withheld: [] }

type ViewEntry = LocalToolCatalogView['entries'][number]

/** The view of a session that keeps these source entries resident, with the definitions it took. */
function keeping(base: LocalToolCatalogViewSource<string>, kept: readonly ViewEntry[]) {
  return {
    read: async (access: Access<string>) => {
      const read = await base.read(access)
      return 'ok' in read ? succeed({ ...read.ok, entries: [...read.ok.entries, ...kept] }) : read
    },
  }
}

const keptOf = (entry: ToolSourceEntry, tenant = tenantA): ViewEntry => ({
  key: {
    layer: { kind: 'tenant', tenant },
    asset: { name: entry.definition.name, adoption: entry.definition.adoption },
  },
  resident: true,
  knownDefinition: entry.definition,
  sourced: true,
})

function world(sources: readonly Source[], kept: readonly ViewEntry[] = []) {
  const shell = authorityFor(officialLayer, 'Shell', 'holding-Shell-1', '1')
  const { registry } = fiberedRegistry(scriptedVerifier([shell]))
  if (!('ok' in register(registry, asA, shell))) throw new Error('setup')
  const held: string[] = []
  const sourced = createLocalEntrySources<string, unknown, ContentBlock>({
    sources: () => sources,
    hold: prefix => {
      held.push(`hold ${prefix}`)
      return () => held.push(`release ${prefix}`)
    },
    codec: createToolMessageResultCodec(4096) as never,
    policy: {
      listTimeoutMs: 50,
      arguments: {
        maxBytes: 4096,
        maxDepth: 16,
        maxItems: 256,
        maxMembers: 64,
        maxStringLength: 1024,
        maxNumberLength: 32,
      },
    },
  })
  return {
    held,
    registry: sourced.registry(registry),
    catalog: createLocalToolCatalog({
      registry,
      availability: allowing,
      view: keeping(catalogView(registry), kept),
      search: catalogSearch,
      sources: sourced.entries,
    }),
  }
}

const inspecting = (access: Access<string>, name: string, command: string | null = null) => ({
  ...access,
  name,
  command,
  consumer,
})
const searching = (access: Access<string>, after: string | null = null, limit = 10) => ({
  ...access,
  query: '',
  consumer,
  invocation: 'direct' as const,
  after,
  limit,
})

describe('the entries of a source in the catalog', () => {
  it('are found, inspected and described like the tools of the registry, and are not resident unless a session keeps them', async () => {
    const { catalog } = world([probe(toA({ entries: [alpha, beta], withheld: [] }))])
    const found = await catalog.search(searching(asA))
    if ('failure' in found) throw new Error(JSON.stringify(found.failure))
    expect(
      found.ok.entries.map(entry => [entry.definition.name, entry.kind, entry.resident]),
    ).toEqual(
      expect.arrayContaining([
        ['Shell', 'available', false],
        ['probe__alpha', 'available', false],
        ['probe__beta', 'known-unavailable', false],
      ]),
    )
    expect(found.ok.withheld).toBeUndefined()

    expect(await catalog.inspect(inspecting(asA, 'probe__alpha', 'stop'))).toEqual({
      ok: {
        kind: 'available',
        definition: alpha.definition,
        executor: alpha.executor,
        layer: { kind: 'tenant', tenant: tenantA },
      },
    })
    expect(await catalog.inspect(inspecting(asA, 'probe__beta'))).toEqual({
      ok: {
        kind: 'known-unavailable',
        definition: beta.definition,
        reason: 'the connection is closed',
      },
    })
    expect(
      await catalog.usage({
        ...inspecting(asA, 'probe__alpha', 'run'),
        adoption: alpha.definition.adoption,
      }),
    ).toMatchObject({ ok: { command: 'run', definition: alpha.definition.adoption } })
    expect(await catalog.inspect(inspecting(asA, 'probe__alpha', 'absent'))).toEqual(
      fail({ kind: 'invalid', field: 'command', reason: 'unknown-command' }),
    )
  })

  it('are read for the asker: another tenant finds none of them and is told the name is unknown', async () => {
    const { catalog } = world([probe(toA({ entries: [alpha], withheld: [] }))])
    const found = await catalog.search(searching(asB))
    if ('failure' in found) throw new Error(JSON.stringify(found.failure))
    expect(found.ok.entries.map(entry => entry.definition.name)).toEqual(['Shell'])
    const unknown = fail({ kind: 'invalid', field: 'name', reason: 'unknown-tool' })
    expect(await catalog.inspect(inspecting(asB, 'probe__alpha'))).toEqual(unknown)
    expect(await catalog.inspect(inspecting(asA, 'probe__never'))).toEqual(unknown)
  })

  it('lists the names that have no definition after the entries, on the first page only', async () => {
    const withheld = [{ name: 'probe__gamma', reason: 'its actions were never listed' }]
    const { catalog } = world([probe(toA({ entries: [alpha], withheld }))])
    const first = await catalog.search(searching(asA, null, 1))
    if ('failure' in first) throw new Error(JSON.stringify(first.failure))
    expect(first.ok.withheld).toEqual(withheld)
    expect(first.ok.next).not.toBeNull()
    const second = await catalog.search(searching(asA, first.ok.next, 1))
    if ('failure' in second) throw new Error(JSON.stringify(second.failure))
    expect(second.ok.withheld).toBeUndefined()
    expect(await catalog.inspect(inspecting(asA, 'probe__gamma'))).toEqual(
      fail({ kind: 'invalid', field: 'name', reason: 'unknown-tool' }),
    )
  })

  it.each([
    ['throws', () => Promise.reject(new Error('down')), 'threw'],
    ['does not answer in time', () => new Promise<ToolSourceListing>(() => {}), 'timeout'],
    [
      'names an entry outside its prefix',
      () => ({
        entries: [testingSourceEntry({ name: 'other__x', category: 'probe' })],
        withheld: [],
      }),
      'breach name-outside-prefix',
    ],
  ])(
    'a source that %s is unavailable, and the registry and the other sources answer as usual',
    async (_name, listing, why) => {
      const other = createMemoryToolEntrySource<string, ContentBlock>({
        prefix: 'other__',
        listing: () => ({
          entries: [testingSourceEntry({ name: 'other__fine', category: 'other' })],
          withheld: [],
        }),
        execute: () => Promise.reject(new Error('unused')),
      })
      const { catalog } = world([probe(listing), other])
      const found = await catalog.search(searching(asA))
      if ('failure' in found) throw new Error(JSON.stringify(found.failure))
      expect(found.ok.entries.map(entry => entry.definition.name).sort()).toEqual([
        'Shell',
        'other__fine',
      ])
      expect(found.ok.withheld).toEqual([
        { name: 'probe__*', reason: `the source of these entries is unavailable (${why})` },
      ])
      expect(await catalog.inspect(inspecting(asA, 'probe__alpha'))).toEqual(
        fail({
          kind: 'unavailable',
          dependency: 'toolEntrySource',
          diagnostic: 'the source of this entry is unavailable',
        }),
      )
      expect(await catalog.inspect(inspecting(asA, 'Shell'))).toMatchObject({
        ok: { kind: 'available' },
      })
    },
  )

  it('a tool of the registry is inspected without asking any source, so a source that hangs holds up none of them', async () => {
    let asked = 0
    const { catalog } = world([
      probe(() => {
        asked += 1
        return new Promise<never>(() => undefined)
      }),
    ])
    const started = Date.now()
    expect(await catalog.inspect(inspecting(asA, 'Shell'))).toMatchObject({
      ok: { kind: 'available' },
    })
    expect(asked).toBe(0)
    expect(Date.now() - started).toBeLessThan(50)
    expect(await catalog.inspect(inspecting(asA, 'probe__alpha'))).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'toolEntrySource' },
    })
    expect(asked).toBeGreaterThan(0)
  })

  it('a source whose list answers a failure is unavailable for that reason', async () => {
    const failing: Source = {
      prefix: 'probe__',
      list: () =>
        Promise.resolve(fail({ kind: 'unavailable', dependency: 'probe', diagnostic: 'no basis' })),
      select: () => undefined,
      execute: () => Promise.reject(new Error('unused')),
    }
    const { catalog } = world([failing])
    const found = await catalog.search(searching(asA))
    if ('failure' in found) throw new Error(JSON.stringify(found.failure))
    expect(found.ok.withheld).toEqual([
      { name: 'probe__*', reason: 'the source of these entries is unavailable (unavailable)' },
    ])
  })

  it('reads again when the entries of a source change during one reading, and answers that the catalog changed only when they never settle', async () => {
    let listings = 0
    let settles = true
    const { catalog } = world([
      probe(() => {
        listings += 1
        const there = settles ? listings > 1 : listings % 2 === 0
        return { entries: there ? [alpha] : [], withheld: [] }
      }),
    ])
    const found = await catalog.search(searching(asA))
    if ('failure' in found) throw new Error(JSON.stringify(found.failure))
    expect(found.ok.entries.map(entry => entry.definition.name)).toContain('probe__alpha')
    expect(listings).toBe(4)
    listings = 0
    settles = false
    expect(await catalog.search(searching(asA))).toEqual(
      fail({
        kind: 'unavailable',
        dependency: 'toolCatalogView',
        diagnostic: 'catalog snapshot changed; retry',
      }),
    )
  })
})

describe('an entry of a source that the session keeps resident', () => {
  const taken = testingSourceEntry({ name: 'probe__alpha', category: 'probe', commands: ['run'] })
  const now = testingSourceEntry({
    name: 'probe__alpha',
    category: 'probe',
    commands: ['run', 'more'],
    revision: '2',
  })

  it('answers with the definition the session took while its source lists the name, with the executor of the source', async () => {
    const { catalog } = world([probe(toA({ entries: [now], withheld: [] }))], [keptOf(taken)])
    expect(await catalog.inspect(inspecting(asA, 'probe__alpha'))).toEqual({
      ok: {
        kind: 'available',
        definition: taken.definition,
        executor: now.executor,
        layer: { kind: 'tenant', tenant: tenantA },
      },
    })
    expect(await catalog.inspect(inspecting(asA, 'probe__alpha', 'more'))).toEqual(
      fail({ kind: 'invalid', field: 'command', reason: 'unknown-command' }),
    )
    const found = await catalog.search(searching(asA))
    if ('failure' in found) throw new Error(JSON.stringify(found.failure))
    expect(found.ok.entries.map(entry => entry.definition.name)).not.toContain('probe__alpha')
  })

  it('stands in with the definition the session took, and the reason, when its source does not list it as available', async () => {
    const down = testingSourceEntry({
      name: 'probe__alpha',
      category: 'probe',
      unavailable: 'the connection is closed',
    })
    const cases = [
      [{ entries: [down], withheld: [] }, 'the connection is closed'],
      [{ entries: [], withheld: [{ name: 'probe__alpha', reason: 'disabled' }] }, 'disabled'],
      [{ entries: [], withheld: [] }, 'the source does not list this entry now'],
    ] as const
    for (const [listing, reason] of cases) {
      const { catalog } = world([probe(toA(listing))], [keptOf(taken)])
      expect(await catalog.inspect(inspecting(asA, 'probe__alpha'))).toEqual({
        ok: { kind: 'known-unavailable', definition: taken.definition, reason },
      })
    }
  })

  it('answers each name with its own: the kept entry, another entry of the source, a tool of the registry', async () => {
    const other = testingSourceEntry({ name: 'probe__beta', category: 'probe', commands: ['run'] })
    const listing = { entries: [other], withheld: [{ name: 'probe__alpha', reason: 'disabled' }] }
    const { catalog } = world([probe(toA(listing))], [keptOf(taken)])
    expect(await catalog.inspect(inspecting(asA, 'probe__alpha'))).toEqual({
      ok: { kind: 'known-unavailable', definition: taken.definition, reason: 'disabled' },
    })
    expect(await catalog.inspect(inspecting(asA, 'probe__beta'))).toMatchObject({
      ok: { kind: 'available', definition: other.definition },
    })
    expect(await catalog.inspect(inspecting(asA, 'Shell'))).toMatchObject({
      ok: { kind: 'available', definition: { name: 'Shell' } },
    })
  })

  it('takes the reason of its own name, not that of another entry the source knows to be unavailable', async () => {
    const listing = { entries: [beta], withheld: [{ name: 'probe__gamma', reason: 'disabled' }] }
    const { catalog } = world([probe(toA(listing))], [keptOf(taken)])
    expect(await catalog.inspect(inspecting(asA, 'probe__alpha'))).toEqual({
      ok: {
        kind: 'known-unavailable',
        definition: taken.definition,
        reason: 'the source does not list this entry now',
      },
    })
  })

  it('stands in the same way when no source is at the point at all', async () => {
    const { catalog } = world([], [keptOf(taken)])
    expect(await catalog.inspect(inspecting(asA, 'probe__alpha'))).toEqual({
      ok: {
        kind: 'known-unavailable',
        definition: taken.definition,
        reason: 'the source does not list this entry now',
      },
    })
  })
})

describe('a call of an entry of a source', () => {
  const call = 'call-1' as ToolCallId
  const fixed = (entry = alpha, command: string | null = 'run'): FixedToolRequest =>
    ({
      availability: {
        kind: 'available',
        definition: entry.definition,
        executor: entry.executor,
        layer: { kind: 'tenant', tenant: tenantA },
      },
      command,
    }) as FixedToolRequest

  async function selecting(source: ReturnType<typeof probe>) {
    const made = world([source])
    await made.catalog.inspect(inspecting(asA, 'probe__alpha'))
    return made
  }

  it('runs the executor of the source with the asker, the command, the arguments and the call', async () => {
    const source = probe(toA({ entries: [alpha], withheld: [] }))
    const { registry, held } = await selecting(source)
    const selected = registry.selectAndPin(asA, fixed(alpha, 'stop'), call)
    if ('failure' in selected) throw new Error(selected.failure.diagnostic)
    expect(selected.ok.loaded.definition).toBe(alpha.definition)
    expect(selected.ok.loaded.key).toEqual({
      layer: { kind: 'tenant', tenant: tenantA },
      asset: { name: 'probe__alpha', adoption: alpha.definition.adoption },
    })
    expect(held).toEqual(['hold probe__'])

    const registration = readToolRegistration(selected.ok.loaded.implementation)
    if (registration?.kind !== 'commands') throw new Error('registration')
    const slot = registration.operations.find(([name]) => name === 'stop')?.[1]
    const signal = new AbortController().signal
    const context = { signal } as ToolExecutionContext
    noteCallFacts(context, { ...asA, call })
    const args = { kind: 'object', entries: [] } as const
    const value = await slot?.author.executor.execute(args, undefined, context)
    expect(value).toEqual(result('probe__alpha stop'))
    expect(source.calls).toEqual([
      {
        ...asA,
        name: 'probe__alpha',
        command: 'stop',
        declared: alpha.definition.kind === 'commands' ? alpha.definition.commands[1] : null,
        arguments: args,
        invocation: call,
        program: false,
        signal,
      },
    ])

    selected.ok.pin.release()
    selected.ok.pin.release()
    expect(held).toEqual(['hold probe__', 'release probe__'])
    expect(selected.ok.repin(asA, call)).toMatchObject({ ok: {} })
    expect(selected.ok.repin(asB, call)).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('holds the arguments to the declared parameters before a source that asks for it, every fault at once, and leaves them to one that does not', async () => {
    const { definition } = alpha
    if (definition.kind !== 'commands') throw new Error('setup')
    const [run, ...rest] = definition.commands
    if (run?.parameters.kind !== 'declared') throw new Error('setup')
    const wanted = readJsonText(
      '{"type":"object","properties":{"city":{"type":"string"},"days":{"type":"integer"}},"required":["city"]}',
      { ...DEFAULT_ENTRY_SOURCE_POLICY.arguments },
    )
    if (wanted.kind !== 'ok') throw new Error('setup')
    const parameters = {
      kind: 'declared' as const,
      value: { ...run.parameters.value, schema: wanted.value },
    }
    const entry: ToolSourceEntry = {
      ...alpha,
      definition: { ...definition, commands: [{ ...run, parameters }, ...rest] },
    }
    const parsing = async (source: Source, text: string) => {
      const { registry } = await selecting(source as ReturnType<typeof probe>)
      const selected = registry.selectAndPin(asA, fixed(entry, 'run'), call)
      if ('failure' in selected) throw new Error(selected.failure.diagnostic)
      const registration = readToolRegistration(selected.ok.loaded.implementation)
      if (registration?.kind !== 'commands') throw new Error('registration')
      const slot = registration.operations.find(([name]) => name === 'run')?.[1]
      return slot?.author.parameters.parse({
        original: text,
        effective: text,
        complete: true,
      } as never)
    }
    const source = probe(toA({ entries: [entry], withheld: [] }))
    const held = { ...source, argumentsChecked: true as const }
    expect(await parsing(held, '{"days":"two"}')).toMatchObject({
      failure: { kind: 'invalid', problems: [{ at: 'city' }, { at: 'days' }] },
    })
    expect(await parsing(held, '{"city":"Oslo"}')).toMatchObject({ ok: { kind: 'object' } })
    expect(await parsing(source, '{"days":"two"}')).toMatchObject({ ok: { kind: 'object' } })
  })

  // TL-71, TL-73: an entry its source opened to programs gives a program the value the source answered.
  it('tells the source that a program made the call, and keeps the value the source gave for it', async () => {
    const open = testingSourceEntry({
      name: 'probe__open',
      category: 'probe',
      program: { maxBytes: 1024 },
    })
    const command = open.definition.kind === 'commands' ? open.definition.commands[0] : undefined
    if (command?.returns.program.kind !== 'json') throw new Error('fixture')
    const declared = command.returns.program
    const data = {
      kind: 'json' as const,
      contract: declared.contract,
      schema: declared.schema,
      value: { kind: 'string' as const, value: 'for the program' },
    }
    const source = createMemoryToolEntrySource<string, ContentBlock>({
      prefix: 'probe__',
      listing: toA({ entries: [open, alpha], withheld: [] }),
      execute: call =>
        Promise.resolve({ ...result('read'), ...(call.program ? { data } : {}) } as never),
    })
    const made = world([source])
    await made.catalog.inspect(inspecting(asA, 'probe__open'))
    const selected = made.registry.selectAndPin(asA, fixed(open, 'run'), call)
    if ('failure' in selected) throw new Error(selected.failure.diagnostic)
    const registration = readToolRegistration(selected.ok.loaded.implementation)
    if (registration?.kind !== 'commands') throw new Error('registration')
    const slot = registration.operations[0]?.[1]
    expect(slot?.author.program).toMatchObject({
      kind: 'json',
      adoption: declared.contract,
      schema: { identity: declared.schema, maxBytes: 1024 },
    })
    const args = { kind: 'object', entries: [] } as const
    const contextOf = () => {
      const context = { signal: new AbortController().signal } as ToolExecutionContext
      noteCallFacts(context, { ...asA, call })
      return context
    }
    const direct = await slot?.author.executor.execute(args, undefined, contextOf())
    expect(direct).toEqual(result('read'))
    const fromProgram = markProgramCall({ context: contextOf() } as never).context
    expect(await slot?.author.executor.execute(args, undefined, fromProgram)).toEqual({
      ...result('read'),
      data,
    })
    expect(source.calls.map(sent => sent.program)).toEqual([false, true])

    // The value is saved beside the message and read back whole; the message keeps its own bound.
    const valued = { ...result('read'), data }
    for (const saved of [valued, result('read')]) {
      const bytes = slot?.author.codec.encode(saved)
      if (bytes === undefined || 'failure' in bytes) throw new Error(JSON.stringify(bytes))
      expect(slot?.author.codec.decode(bytes.ok)).toEqual({ ok: saved })
      expect(slot?.author.output.check({ arguments: args, value: saved })).toEqual({ ok: saved })
    }
    const long = { ...result('x'.repeat(8192)), data }
    expect(slot?.author.codec.encode(long)).toMatchObject({ failure: {} })
    const unreadable = { failure: { reason: 'invalid-result-with-data' } }
    for (const value of [null, 'text', [], { ...valued, data: 'none' }, { ...valued, data: [] }])
      expect(slot?.author.codec.encode(value)).toEqual(unreadable)
    const bytesOf = (text: string) => new TextEncoder().encode(text)
    const message = JSON.stringify(JSON.stringify(result('read')))
    for (const saved of [
      '[]',
      'null',
      '{"message":1}',
      '{"message":1,"data":{"kind":"none"}}',
      `{"message":${message},"data":[]}`,
      `{"message":${message}}`,
      'not json',
    ])
      expect(slot?.author.codec.decode(bytesOf(saved))).toEqual(unreadable)
    expect(slot?.author.codec.decode(new Uint8Array([0xff, 0xfe]))).toEqual(unreadable)
    const refused = slot?.author.codec.decode(bytesOf('{"message":"{}","data":{"kind":"none"}}'))
    expect(refused).toMatchObject({ failure: { reason: expect.any(String) } })
    expect(refused).not.toEqual(unreadable)
    const program = slot?.author.program
    if (program?.kind !== 'json') throw new Error('the operation declares no value for a program')
    expect(program.schema.ref.id).toBe(declared.schema.id)
    expect(await program.schema.ref.load()).toMatchObject({ origin: 'static' })
    const closed = readToolRegistration(
      (() => {
        const kept = made.registry.selectAndPin(asA, fixed(alpha, 'run'), call)
        if ('failure' in kept) throw new Error(kept.failure.diagnostic)
        return kept.ok.loaded.implementation
      })(),
    )
    if (closed?.kind !== 'commands') throw new Error('registration')
    expect(closed.operations[0]?.[1].author.codec.encode(valued)).toMatchObject({ failure: {} })
  })

  it('is refused when the executor is asked without the facts of its call', async () => {
    const { registry } = await selecting(probe(toA({ entries: [alpha], withheld: [] })))
    const selected = registry.selectAndPin(asA, fixed(), call)
    if ('failure' in selected) throw new Error(selected.failure.diagnostic)
    const registration = readToolRegistration(selected.ok.loaded.implementation)
    if (registration?.kind !== 'commands') throw new Error('registration')
    const slot = registration.operations[0]?.[1]
    const context = { signal: new AbortController().signal } as ToolExecutionContext
    expect(() =>
      slot?.author.executor.execute({ kind: 'object', entries: [] }, undefined, context),
    ).toThrow('the call of the source entry is not known')
  })

  it('runs as it was fixed when the source lists the name under another definition: the source judges the command', async () => {
    const now = testingSourceEntry({
      name: 'probe__alpha',
      category: 'probe',
      commands: ['run'],
      revision: '2',
    })
    const { registry } = await selecting(probe(toA({ entries: [now], withheld: [] })))
    const selected = registry.selectAndPin(asA, fixed(), call)
    if ('failure' in selected) throw new Error(selected.failure.diagnostic)
    const registration = readToolRegistration(selected.ok.loaded.implementation)
    if (registration?.kind !== 'commands') throw new Error('registration')
    expect(registration.operations.map(([name]) => name)).toEqual(['run', 'stop'])
    expect(registry.peek(asA, fixed().availability as never)).toMatchObject({ ok: {} })
  })

  it.each([
    [
      'the entry is no longer available',
      testingSourceEntry({ name: 'probe__alpha', category: 'probe', unavailable: 'closed' }),
      'the source entry is not available now',
    ],
  ])('is not selected when %s', async (_name, now, diagnostic) => {
    const { registry, held } = await selecting(probe(toA({ entries: [now], withheld: [] })))
    const selected = registry.selectAndPin(asA, fixed(), call)
    expect(selected).toEqual(fail({ kind: 'unavailable', diagnostic }))
    expect(registry.peek(asA, fixed().availability as never)).toEqual(
      fail({ kind: 'unavailable', diagnostic }),
    )
    expect(held).toEqual([])
  })

  it('is not selected when the source lists the name with another executor than the call was fixed with', async () => {
    const swapped = {
      ...alpha,
      executor: { ...alpha.executor, digest: `sha256:${'1'.repeat(64)}` },
    }
    const diagnostic = 'the source entry has another executor than the one the call was fixed with'
    const { registry } = await selecting(probe(toA({ entries: [swapped], withheld: [] })))
    expect(registry.selectAndPin(asA, fixed(), call)).toEqual(
      fail({ kind: 'unavailable', diagnostic }),
    )
    expect(registry.peek(asA, fixed().availability as never)).toEqual(
      fail({ kind: 'unavailable', diagnostic }),
    )
  })

  it('is not selected for another tenant, nor once the source left the point', async () => {
    const source = probe(toA({ entries: [alpha], withheld: [] }))
    const { registry } = await selecting(source)
    expect(registry.selectAndPin(asB, fixed(), call)).toEqual(
      fail({ kind: 'unavailable', diagnostic: 'the source entry is not available now' }),
    )
    const gone = world([])
    expect(gone.registry.selectAndPin(asA, fixed(), call)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('leaves the tools of the registry to the registry', async () => {
    const { registry, catalog } = world([probe(toA({ entries: [alpha], withheld: [] }))])
    const shell = await catalog.inspect(inspecting(asA, 'Shell'))
    if ('failure' in shell || shell.ok.kind !== 'available') throw new Error('setup')
    const selected = registry.selectAndPin(
      asA,
      { availability: shell.ok, command: null } as FixedToolRequest,
      call,
    )
    expect(selected).toMatchObject({ ok: { loaded: { definition: { name: 'Shell' } } } })
    expect(registry.peek(asA, shell.ok)).toMatchObject({ ok: { definition: { name: 'Shell' } } })
  })
})

describe('one name looked up for an adoption', () => {
  const POLICY_ARGUMENTS = {
    maxBytes: 4096,
    maxDepth: 16,
    maxItems: 256,
    maxMembers: 64,
    maxStringLength: 1024,
    maxNumberLength: 32,
  }
  const entriesOf = (sources: readonly Source[], listTimeoutMs = 50) =>
    createLocalEntrySources<string, unknown, ContentBlock>({
      sources: () => sources,
      hold: () => () => {},
      codec: createToolMessageResultCodec(4096) as never,
      policy: { listTimeoutMs, arguments: POLICY_ARGUMENTS },
    }).entries
  const later = (ms: number, listing: ToolSourceListing) => () =>
    new Promise<ToolSourceListing>(resolve => setTimeout(() => resolve(listing), ms))

  it('answers the entry its source lists to the asker', async () => {
    const found = await entriesOf([probe(toA({ entries: [alpha], withheld: [] }))]).entry(
      asA,
      'probe__alpha',
    )
    expect(found).toMatchObject({ definition: { name: 'probe__alpha' } })
  })

  it('waits for the source as long as the policy says, and no longer', async () => {
    const slow = probe(later(300, { entries: [alpha], withheld: [] }))
    expect(await entriesOf([slow], 50).entry(asA, 'probe__alpha')).toBe(
      'its source cannot be read now (timeout)',
    )
    expect(await entriesOf([slow], 2000).entry(asA, 'probe__alpha')).toMatchObject({
      definition: { name: 'probe__alpha' },
    })
  })

  it('tells what its source offers, that it does not, and that it cannot be told', async () => {
    const look = (source: Source | null, asker = asA) =>
      entriesOf(source === null ? [] : [source]).look(asker, 'probe__alpha')
    const withheld = { entries: [], withheld: [{ name: 'probe__alpha', reason: 'not set up' }] }
    const offering = probe(toA({ entries: [alpha], withheld: [] }))
    expect(await look(offering)).toEqual({ kind: 'listed', entry: alpha })
    expect(await look(offering, asB)).toEqual({ kind: 'absent' })
    for (const source of [null, probe(() => withheld), probe(later(300, withheld))])
      expect(await look(source)).toMatchObject({ kind: 'unread' })
  })

  it.each([
    ['no source claims it', [] as Source[], 'no source of tool entries claims it now'],
    [
      'the source withholds it',
      [probe(() => ({ entries: [], withheld: [{ name: 'probe__alpha', reason: 'not set up' }] }))],
      'it is withheld (not set up)',
    ],
    [
      'the source does not list it to the asker',
      [probe(toA({ entries: [alpha], withheld: [] }))],
      'its source does not list it to this session',
    ],
  ])('says why when %s', async (_case, sources, said) => {
    const asker = said.includes('does not list') ? asB : asA
    expect(await entriesOf(sources).entry(asker, 'probe__alpha')).toBe(said)
  })
})
