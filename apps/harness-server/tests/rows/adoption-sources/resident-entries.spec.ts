import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { fail } from '@omne-harness/operation-result'
import {
  decide,
  type ResidentTool,
  type RunId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { testingIntakeGuards } from '@omne-harness/session-contract/testing'
import type { Access } from '@omne-harness/tool-contract'
import type {
  ToolMessageContentBlock,
  ToolSourceListing,
} from '@omne-harness/tool-contract/provider'
import {
  createMemoryToolEntrySource,
  testingSourceEntry,
} from '@omne-harness/tool-contract/testing'
import {
  toolEntrySourcesKey,
  toolEntrySourcesPlugin,
  toolGenerationsKey,
  type ToolEntrySourcesService,
  type ToolGenerations,
} from '@omne-harness/tool-cordis-contract/cordis'
import { residentToolsProblem } from '../../../src/rows/adoption-sources/residents.ts'
import { AdoptionSourcesImpl } from '../../../src/rows/adoption-sources/sources.ts'
import { agentAdoptionsConfig } from '../../../src/rows/agent-adoptions/config.ts'
import { tableMappings } from '../../../src/rows/agent-adoptions/held-definitions.ts'
import { buildTable } from '../../../src/rows/agent-adoptions/table.ts'
import { toolBindingsRow } from '../../../src/rows/tool-bindings/index.ts'
import { createToolHostPlugin } from '../../../src/rows/tool-host/index.ts'
import { got } from '../../entry/support.ts'
import {
  access,
  candidateOf,
  createCommand,
  entryConfig,
  factsOf,
  mappingConfig,
} from '../adoptions/support.ts'
import { TEST_CONSTRUCTION, authorityOf, releaseFixture } from '../tool-host/support.ts'

type Plain = Record<string, unknown>
type Listing = ToolSourceListing

const LOOKUP = testingSourceEntry({ name: 'fix__lookup', category: 'plugin', capability: 'fix' })
const listingOf = (...entries: (typeof LOOKUP)[]): Listing => ({ entries, withheld: [] })

const toolRef = (name: string) => ({ capability: { category: 'tool', name }, resident: true })
const naming = (...names: string[]) =>
  mappingConfig(
    entryConfig('alpha', {
      definition: {
        category: 'AgentDefinition',
        type: 'master',
        summary: 'Looks things up.',
        name: 'alpha',
        references: names.map(toolRef),
        attributes: [],
      },
    }),
  )

const disposers: (() => Promise<unknown> | unknown)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

type Source = Readonly<{
  prefix?: string
  /** The time the tool-bindings row gives a source to list; 5000 unless given. */
  listTimeoutMs?: number
  listing?: (asker: Access<unknown>) => Listing | Promise<Listing>
  list?: 'fails' | 'throws'
}>

/** Release tools loaded, a tenant that holds no tool, and one source of tool entries under `fix__` unless left out. */
async function sourceWith(config: Plain, given: Source | null = {}) {
  const fixture = await releaseFixture()
  const bindings = fixture.root.plugin(toolBindingsRow, {
    sources: { resultMaxBytes: 65_536, listTimeoutMs: given?.listTimeoutMs ?? 5000 },
  })
  await bindings
  disposers.push(() => bindings.dispose())
  const host = fixture.root.plugin(createToolHostPlugin(), { construction: TEST_CONSTRUCTION })
  await host
  disposers.push(() => host.dispose())
  const generations = got(
    fixture.root.get(toolGenerationsKey),
    'toolGenerations',
  ) as ToolGenerations<unknown, unknown, never>
  const loaded = await generations.ensureLoaded({
    authority: authorityOf(fixture.manifest, 'Files'),
    access: fixture.registrant,
  })
  expect(loaded).toMatchObject({ ok: { state: 'loaded' } })
  const asked: Access<unknown>[] = []
  const entries = fixture.root.plugin({
    name: 'entry-sources-probe',
    apply(ctx: Context) {
      ctx.provide(assetCategoriesKey, { held: () => ({ kind: 'read', entries: [] }) } as never)
      ctx.plugin(toolEntrySourcesPlugin)
      if (given === null) return
      ctx.inject([toolEntrySourcesKey], child => {
        const memory = createMemoryToolEntrySource<unknown, ToolMessageContentBlock>({
          prefix: given.prefix ?? 'fix__',
          listing: asker => (given.listing ?? (() => listingOf(LOOKUP)))(asker),
          execute: () => Promise.reject(new Error('not called here')),
        })
        const source = {
          ...memory,
          list: async (asker: Access<unknown>) => {
            asked.push(asker)
            if (given.list === 'throws') throw new Error('the source fell over')
            if (given.list === 'fails')
              return fail({ kind: 'unavailable' as const, dependency: 'x', diagnostic: 'down' })
            return memory.list(asker)
          },
        }
        ;(
          child.get(toolEntrySourcesKey) as ToolEntrySourcesService<
            unknown,
            ToolMessageContentBlock
          >
        ).contribute(source as never)
      })
    },
  })
  await entries
  disposers.push(() => entries.dispose())
  const table = await buildTable(agentAdoptionsConfig.parse(config))
  const reported: string[] = []
  let source: AdoptionSourcesImpl | undefined
  await fixture.root.plugin({
    name: 'adoption-source-probe',
    apply(ctx: Context) {
      source = new AdoptionSourcesImpl(ctx, tableMappings(table), reason => {
        reported.push(reason)
      })
    },
  })
  return { fixture, source: got(source, 'adoption source'), reported, asked }
}

async function created(source: AdoptionSourcesImpl) {
  const command = createCommand('alpha')
  const outcome = await source.prepare(command, access)
  if (!('ok' in outcome)) throw new Error(`expected material: ${JSON.stringify(outcome)}`)
  const initial = factsOf(outcome.ok[0]!)['initialAdoption'] as Plain
  return {
    command,
    guards: outcome.ok,
    residents: initial['newResidents'] as ResidentTool[],
    keys: initial['residentBindings'] as NonNullable<WorkSnapshot['residentKeys']>,
  }
}

const RUN = 'run-1' as RunId
/** The session as its creation left it: it keeps what the creation took, and has not run. */
const madeWith = (made: Awaited<ReturnType<typeof created>>): WorkSnapshot =>
  ({
    session: access.session,
    tenant: access.tenant,
    definition: { name: 'alpha', adopted: candidateOf('alpha') },
    creation: { workspace: null, workspaceAttachment: null },
    run: { kind: 'none' },
    declarations: [],
    residents: made.residents,
    residentKeys: made.keys,
  }) as unknown as WorkSnapshot

async function firstRun(source: AdoptionSourcesImpl, work: WorkSnapshot) {
  const answer = await source.forRun(access, { work, run: RUN })
  if (!('ok' in answer) || answer.ok.kind !== 'adopt') throw new Error(JSON.stringify(answer))
  return answer.ok.residentAdoption
}

describe('a definition that keeps a tool of a source of tool entries resident', () => {
  it('the creation leaves it out and says why: the session has no work principal to ask the source with; the other residents are taken, and the source is not asked', async () => {
    const { source, reported, asked } = await sourceWith(naming('Files', 'fix__lookup'))
    const made = await created(source)
    expect(made.residents.map(item => item.capability)).toEqual(['Files'])
    expect(made.keys.map(pair => pair.capability)).toEqual(['Files'])
    expect(reported).toEqual([
      'resident tool fix__lookup: the session has no work principal to ask its source with yet; its first run adopts it',
    ])
    expect(asked).toEqual([])
    const guards = [...made.guards, ...testingIntakeGuards(made.command)]
    const decision = decide(null, made.command, guards, null, { compaction: null })
    expect(decision.kind).toBe('entries')
  })

  it('the first run asks the source as the work principal of the session and adopts what it lists, with its definition and shape and no registry key', async () => {
    const { source, reported, asked } = await sourceWith(naming('Files', 'fix__lookup'))
    const adoption = await firstRun(source, madeWith(await created(source)))
    expect(adoption?.residents.map(item => item.capability)).toEqual(['fix__lookup'])
    const [lookup] = adoption?.residents ?? []
    expect(lookup).toMatchObject({
      version: LOOKUP.definition.adoption.digest,
      definition: { kind: 'string', value: JSON.stringify(LOOKUP.definition) },
      admitted: { owner: 'conformance', record: 'plugin/fix' },
    })
    expect(lookup?.shape).toBeDefined()
    expect(adoption?.keys.map(pair => pair.capability)).toEqual(['Files'])
    expect(asked).toEqual([access])
    expect(reported).toEqual([
      'resident tool fix__lookup: the session has no work principal to ask its source with yet; its first run adopts it',
    ])
  })

  it('an entry the source lists as known and unavailable is taken with its definition all the same', async () => {
    const down = testingSourceEntry({
      name: 'fix__lookup',
      category: 'plugin',
      capability: 'fix',
      unavailable: 'the notes are being rebuilt',
    })
    const { source } = await sourceWith(naming('fix__lookup'), { listing: () => listingOf(down) })
    const adoption = await firstRun(source, madeWith(await created(source)))
    expect(adoption?.residents.map(item => item.capability)).toEqual(['fix__lookup'])
  })

  it.each([
    [
      'withheld',
      {
        listing: () => ({ entries: [], withheld: [{ name: 'fix__lookup', reason: 'not set up' }] }),
      },
      'resident tool fix__lookup: it is withheld (not set up)',
    ],
    [
      'not listed to this session',
      { listing: () => listingOf() },
      'resident tool fix__lookup: its source does not list it to this session',
    ],
    [
      'unreadable',
      { list: 'fails' as const },
      'resident tool fix__lookup: its source cannot be read now (unavailable)',
    ],
    [
      'thrown',
      { list: 'throws' as const },
      'resident tool fix__lookup: its source cannot be read now (threw)',
    ],
  ])(
    'an entry %s at the run is left out with its reason; the run starts and the other residents stand',
    async (_case, given, said) => {
      const { source, reported } = await sourceWith(naming('Files', 'fix__lookup'), given)
      const made = await created(source)
      reported.length = 0
      const adoption = await firstRun(source, madeWith(made))
      expect(adoption?.residents ?? []).toEqual([])
      expect(reported).toEqual([said])
    },
  )

  it('waits for the source as long as the tool-bindings row is configured to, and no longer', async () => {
    const slow = () =>
      new Promise<Listing>(resolve => setTimeout(() => resolve(listingOf(LOOKUP)), 300))
    const { source, reported } = await sourceWith(naming('fix__lookup'), {
      listing: slow,
      listTimeoutMs: 50,
    })
    const made = await created(source)
    reported.length = 0
    expect((await firstRun(source, madeWith(made)))?.residents ?? []).toEqual([])
    expect(reported).toEqual(['resident tool fix__lookup: its source cannot be read now (timeout)'])
  })

  it('an entry the session keeps already is not asked for again', async () => {
    const { source, asked } = await sourceWith(naming('fix__lookup'))
    const made = await created(source)
    const first = await firstRun(source, madeWith(made))
    const kept = { ...madeWith(made), residents: first?.residents ?? [] } as WorkSnapshot
    asked.length = 0
    expect(await firstRun(source, kept)).toBeUndefined()
    expect(asked).toEqual([])
  })
})

const UNCLAIMED =
  'the resident tool Fax is not a tool of the trusted release, nor one this tenant holds in force, nor under the prefix of a source of tool entries'

describe('a resident tool no source claims', () => {
  it.each([
    ['no source of tool entries at all', null],
    ['a source under another prefix', { prefix: 'other__' }],
  ])(
    'fails the creation as invalid with a reason that names it, with %s; nothing is left out in its place',
    async (_case, given) => {
      const { source, reported } = await sourceWith(naming('Files', 'Fax'), given)
      expect(await source.prepare(createCommand('alpha'), access)).toEqual({
        failure: { kind: 'invalid', field: 'definition', reason: UNCLAIMED },
      })
      expect(reported).toEqual([])
    },
  )

  it('a run of a definition that names it waits: the session exists, so its adoption is unavailable, not invalid', async () => {
    const { source } = await sourceWith(naming('Fax'))
    const nothingKept = madeWith({ residents: [], keys: [] } as never)
    expect(await source.forRun(access, { work: nothingKept, run: RUN })).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: UNCLAIMED },
    })
  })

  it('is told before any session is made, in the words the creation refuses it with', async () => {
    const { fixture } = await sourceWith(naming('Files', 'Fax'))
    expect(await residentToolsProblem(fixture.root, access.tenant, ['Files', 'Fax'])).toBe(
      UNCLAIMED,
    )
    expect(
      await residentToolsProblem(fixture.root, access.tenant, ['Files', 'fix__lookup']),
    ).toBeUndefined()
  })

  it('the host log says why the session is not created', async () => {
    const { fixture, source } = await sourceWith(naming('Fax'))
    await source.prepare(createCommand('alpha'), access)
    const lines = fixture.logs.map(message => JSON.stringify(message))
    expect(lines.filter(line => line.includes('is not created'))).toEqual([
      expect.stringContaining(UNCLAIMED),
    ])
  })
})

describe('what the creation itself declares', () => {
  it('a definition of a source entry the caller declares is not taken: the guard does not carry it, and Session refuses the creation', async () => {
    const { source } = await sourceWith(naming('fix__lookup'))
    const forged: ResidentTool = {
      capability: 'fix__lookup',
      version: 'sha256:forged',
      shape: { kind: 'null' },
      admitted: { owner: 'caller', record: 'plugin/fix', revision: '1', digest: 'sha256:forged' },
      definition: { kind: 'string', value: '{"name":"fix__lookup"}' },
    }
    const command = createCommand('alpha', { residentAdoption: { residents: [forged], keys: [] } })
    const outcome = await source.prepare(command, access)
    if (!('ok' in outcome)) throw new Error(JSON.stringify(outcome))
    const initial = factsOf(outcome.ok[0]!)['initialAdoption'] as Plain
    expect(initial['newResidents']).toEqual([])
    const guards = [...outcome.ok, ...testingIntakeGuards(command)]
    expect(decide(null, command, guards, null, { compaction: null })).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'invalid' },
    })
  })
})
