import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import {
  decide,
  type AdoptionEvidenceCommand,
  type ResidentTool,
  type RunId,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { evidence, testingIntakeGuards } from '@omne-harness/session-contract/testing'
import { encodeResidentKey } from '@omne-harness/tool-contract'
import { toolGenerationsKey, type ToolGenerations } from '@omne-harness/tool-cordis-contract/cordis'
import {
  AdoptionSourcesImpl,
  type MadeFromRead,
} from '../../../src/rows/adoption-sources/sources.ts'
import { toolBindingsRow } from '../../../src/rows/tool-bindings/index.ts'
import { createToolHostPlugin } from '../../../src/rows/tool-host/index.ts'
import { got } from '../../entry/support.ts'
import type { AssetReference } from '@omne-harness/agent-contract'
import { brought, candidateOf, holding, readingOf, type Brought } from '../adoptions/definitions.ts'
import { access, createCommand, deployed, factsOf } from '../adoptions/support.ts'
import {
  TEST_CONSTRUCTION,
  authorityOf,
  entryOf,
  releaseFixture,
  type ReleaseFixture,
} from '../tool-host/support.ts'

type Plain = Record<string, unknown>
type Create = Extract<AdoptionEvidenceCommand, { kind: 'create' }>

const toolRef = (name: string, resident = true) => ({
  capability: { category: 'tool', name },
  resident,
})

const withReferences = (name: string, references: readonly AssetReference[]) =>
  brought(name, {
    references,
    attributes: [],
  })

const CODING = withReferences('alpha', [toolRef('Files'), toolRef('Shell')])

const residentsOf = async (mappings: ReturnType<typeof readingOf>) => {
  const read = await mappings.named({ tenant: access.tenant }, 'alpha')
  if (read.kind !== 'found') throw new Error(JSON.stringify(read))
  return read.entry.residentReferences
}

const disposers: (() => Promise<unknown> | unknown)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

type Options = Readonly<{
  loaded?: readonly string[]
  tools?: 'absent'
  madeFrom?: MadeFromRead
  held?: readonly string[]
}>

async function sourceOn(config: readonly Brought[], options: Options = {}) {
  const fixture: ReleaseFixture = await releaseFixture()
  if (options.tools !== 'absent') {
    const bindings = fixture.root.plugin(toolBindingsRow)
    await bindings
    disposers.push(() => bindings.dispose())
    const host = fixture.root.plugin(createToolHostPlugin(), { construction: TEST_CONSTRUCTION })
    await host
    disposers.push(() => host.dispose())
    const generations = got(
      fixture.root.get(toolGenerationsKey),
      'toolGenerations',
    ) as ToolGenerations<unknown, unknown, never>
    for (const name of options.loaded ?? ['Files', 'Shell']) {
      const loaded = await generations.ensureLoaded({
        authority: authorityOf(fixture.manifest, name),
        access: fixture.registrant,
      })
      expect(loaded).toMatchObject({ ok: { state: 'loaded' } })
    }
  }
  const { held } = options
  const mappings = readingOf(
    config,
    held === undefined ? {} : { layers: async () => holding(held) },
  )
  let source: AdoptionSourcesImpl | undefined
  await fixture.root.plugin({
    name: 'adoption-source-probe',
    apply(ctx: Context) {
      source = new AdoptionSourcesImpl(ctx, mappings, undefined, options.madeFrom)
    },
  })
  return { fixture, source: got(source, 'adoption source'), mappings }
}

const prepare = (source: AdoptionSourcesImpl, command: Create) => source.prepare(command, access)

function initialOf(outcome: Awaited<ReturnType<AdoptionSourcesImpl['prepare']>>): Plain {
  if (!('ok' in outcome)) throw new Error(`expected material: ${JSON.stringify(outcome)}`)
  return factsOf(outcome.ok[0]!)['initialAdoption'] as Plain
}

const bindingOf = (resident: Plain) => {
  const admitted = resident['admitted'] as Plain
  return {
    owner: admitted['owner'],
    name: resident['capability'],
    revision: resident['version'],
    digest: admitted['digest'],
  }
}

describe('a mapping that names resident tools', () => {
  it('gives each named tool as a new resident and a binding key, in the order of the definition; the bindings are the release asset adoptions', async () => {
    const { fixture, source } = await sourceOn(deployed(CODING))
    const initial = initialOf(await prepare(source, createCommand('alpha')))
    const residents = initial['newResidents'] as Plain[]
    expect(residents.map(item => item['capability'])).toEqual(['Files', 'Shell'])
    for (const name of ['Files', 'Shell']) {
      const resident = residents.find(item => item['capability'] === name)!
      const { asset } = entryOf(fixture.manifest, name)
      expect(bindingOf(resident)).toEqual(asset.adoption)
      expect(resident['admitted']).toMatchObject({ record: `tool-release.json#${name}/asset` })
    }
    const keys = initial['residentBindings'] as Plain[]
    expect(keys).toEqual(
      ['Files', 'Shell'].map(name => {
        const encoded = encodeResidentKey({
          layer: { kind: 'official' },
          asset: entryOf(fixture.manifest, name).asset,
        })
        if (!('ok' in encoded)) throw new Error('unencodable')
        return { capability: name, key: encoded.ok }
      }),
    )
  })

  it('Session accepts the guard and writes one admitted resident per tool', async () => {
    const { source } = await sourceOn(deployed(CODING))
    const command = createCommand('alpha')
    const outcome = await prepare(source, command)
    if (!('ok' in outcome)) throw new Error(JSON.stringify(outcome))
    const guards = [...outcome.ok, ...testingIntakeGuards(command)]
    const decision = decide(null, command, guards, null, { compaction: null })
    expect(decision.kind).toBe('entries')
    if (decision.kind !== 'entries') return
    expect(
      decision.entries.filter(entry => entry.kind === 'session.tool-resident-admitted'),
    ).toHaveLength(2)
  })

  it('a tool the release does not hold, where what the tenant holds cannot be read, fails the creation with a diagnostic; no resident is left out', async () => {
    const config = deployed(
      withReferences('alpha', [toolRef('Files'), toolRef('Fax'), toolRef('Shell')]),
    )
    const { source } = await sourceOn(config)
    expect(await prepare(source, createCommand('alpha'))).toEqual({
      failure: {
        kind: 'unavailable',
        owner: '@omne-harness/harness-server',
        diagnostic: 'resident tools: what the tenant holds as Fax cannot be read',
      },
    })
  })

  it('a named tool that is not live fails the creation: a session access cannot load an official author', async () => {
    const { source } = await sourceOn(deployed(CODING), { loaded: ['Files'] })
    expect(await prepare(source, createCommand('alpha'))).toMatchObject({
      failure: {
        kind: 'unavailable',
        diagnostic: expect.stringContaining('Files, Shell could not be planned'),
      },
    })
  })

  it('an absent binding registry fails the creation with a diagnostic', async () => {
    const { source } = await sourceOn(deployed(CODING), { tools: 'absent' })
    expect(await prepare(source, createCommand('alpha'))).toEqual({
      failure: {
        kind: 'unavailable',
        owner: '@omne-harness/harness-server',
        diagnostic: 'resident tools: the tool binding registry (toolBindings) is absent',
      },
    })
  })

  it('a create without an access fails the creation, it does not plan for nobody', async () => {
    const { source } = await sourceOn(deployed(CODING))
    expect(await source.prepare(createCommand('alpha'))).toMatchObject({
      failure: {
        kind: 'unavailable',
        diagnostic: 'resident tools: the create carries no access to plan them with',
      },
    })
  })
})

describe('what a creation itself declares', () => {
  it('a declared resident that the mapping does not name is invalid, even when the mapping names others', async () => {
    const { source } = await sourceOn(deployed(CODING))
    const command = createCommand('alpha', {
      residentAdoption: { residents: [], keys: [{ capability: 'Fax', key: 'k' as never }] },
    })
    expect(await prepare(source, command)).toMatchObject({
      failure: { kind: 'invalid', field: 'residentAdoption' },
    })
  })

  it('a declaration within the mapping is not refused by the source; Session compares it with the guard', async () => {
    const { source } = await sourceOn(deployed(CODING))
    const planned = initialOf(await prepare(source, createCommand('alpha')))
    const command = createCommand('alpha', {
      residentAdoption: {
        residents: planned['newResidents'] as never,
        keys: planned['residentBindings'] as never,
      },
    })
    const outcome = await prepare(source, command)
    if (!('ok' in outcome)) throw new Error(JSON.stringify(outcome))
    const guards = [...outcome.ok, ...testingIntakeGuards(command)]
    expect(decide(null, command, guards, null, { compaction: null }).kind).toBe('entries')
  })
})

const PARENT = 'parent-session' as SessionId
const FORK = {
  relation: { kind: 'child', parent: PARENT, basis: evidence('dispatch') },
  fork: { source: PARENT, point: { epoch: 'epoch:1', upper: '4', position: '9' } },
} as const
/** A tool the parent took that its definition does not name now, in a version of its own. */
const TAKEN: ResidentTool = {
  capability: 'Web',
  version: 'taken-before',
  shape: { kind: 'null' },
  admitted: evidence('Web@taken-before'),
}
const KEPT = {
  residents: [TAKEN],
  residentKeys: [{ capability: 'Web', key: 'web-key' as never }],
  segments: [{ key: 'skills', text: '## Skills\n- one', sources: [] }],
}
/** The parent as its maintainer reads it: under this definition, keeping what `KEPT` holds. */
const parentUnder =
  (definition: string): MadeFromRead =>
  async () => ({
    access,
    work: {
      definition: { name: definition },
      creation: {},
      run: { kind: 'none' },
      ...KEPT,
    } as never,
  })

describe('a session forked from another under the definition of that one', () => {
  it('keeps what its source keeps, as the source took it: the definition is not evaluated, and no tool service is read', async () => {
    const { source } = await sourceOn(deployed(CODING), {
      tools: 'absent',
      madeFrom: parentUnder('alpha'),
    })
    const initial = initialOf(await prepare(source, createCommand('alpha', FORK)))
    expect(initial['newResidents']).toEqual(KEPT.residents)
    expect(initial['residentBindings']).toEqual(KEPT.residentKeys)
    expect(initial['newSegments']).toEqual(KEPT.segments)
  })

  it('evaluates its own definition when it names another one than its source stands under', async () => {
    const { source } = await sourceOn(deployed(CODING), { madeFrom: parentUnder('beta') })
    const initial = initialOf(await prepare(source, createCommand('alpha', FORK)))
    const residents = initial['newResidents'] as Plain[]
    expect(residents.map(item => item['capability'])).toEqual(['Files', 'Shell'])
    expect(initial['newSegments']).toBeUndefined()
  })

  it('evaluates its own definition when it is made from another session without being forked from it', async () => {
    const { source } = await sourceOn(deployed(CODING), { madeFrom: parentUnder('alpha') })
    const delegated = createCommand('alpha', { relation: FORK.relation })
    const residents = initialOf(await prepare(source, delegated))['newResidents'] as Plain[]
    expect(residents.map(item => item['capability'])).toEqual(['Files', 'Shell'])
  })

  it('is not made while its source cannot be read: nothing is evaluated in its place', async () => {
    const { source } = await sourceOn(deployed(CODING), { madeFrom: async () => undefined })
    expect(await prepare(source, createCommand('alpha', FORK))).toMatchObject({
      failure: {
        kind: 'unavailable',
        diagnostic: 'the session this one is made from cannot be read',
      },
    })
  })
})

describe('the first run of a session forked under the definition of its source', () => {
  const run = 'run-1' as RunId
  /** The forked session as it stands: it keeps what it took, though its definition names Files and Shell. */
  const forked = (ran: boolean): WorkSnapshot =>
    ({
      session: access.session,
      definition: { name: 'alpha', adopted: candidateOf('alpha') },
      creation: { workspace: null, workspaceAttachment: null, ...FORK },
      run: ran ? { kind: 'terminal', terminal: { run: 'run-0' } } : { kind: 'none' },
      declarations: [],
      residents: [],
      residentKeys: [],
    }) as unknown as WorkSnapshot

  it('adopts what the session stands at and evaluates nothing anew', async () => {
    const { source } = await sourceOn(deployed(CODING), { madeFrom: parentUnder('alpha') })
    expect(await source.forRun(access, { work: forked(false), run })).toEqual({
      ok: { kind: 'adopt', candidate: candidateOf('alpha') },
    })
  })

  it('is no longer the first once the session has run: the definition is evaluated as for any session', async () => {
    const { source } = await sourceOn(deployed(CODING), { madeFrom: parentUnder('alpha') })
    const answer = await source.forRun(access, { work: forked(true), run })
    if (!('ok' in answer) || answer.ok.kind !== 'adopt') throw new Error(JSON.stringify(answer))
    expect(answer.ok.residentAdoption?.residents.map(item => item.capability)).toEqual([
      'Files',
      'Shell',
    ])
  })

  it('evaluates its definition where it names another one than its source, or the source cannot be read now', async () => {
    const adoptedBy = (answer: Awaited<ReturnType<AdoptionSourcesImpl['forRun']>>) => {
      if (!('ok' in answer) || answer.ok.kind !== 'adopt') throw new Error(JSON.stringify(answer))
      const adoption = answer.ok.residentAdoption
      return {
        tools: adoption?.residents.map(item => item.capability),
        noticed: adoption?.notice !== undefined,
      }
    }
    const other = await sourceOn(deployed(CODING), { madeFrom: parentUnder('beta') })
    // Its first request computes its own layers and declares these tools: no notice says otherwise.
    expect(adoptedBy(await other.source.forRun(access, { work: forked(false), run }))).toEqual({
      tools: ['Files', 'Shell'],
      noticed: false,
    })
    const gone = await sourceOn(deployed(CODING), { madeFrom: async () => undefined })
    // It may still carry the declarations of its source: the tools it takes now come with their notice.
    expect(adoptedBy(await gone.source.forRun(access, { work: forked(false), run }))).toEqual({
      tools: ['Files', 'Shell'],
      noticed: true,
    })
  })
})

describe('the first run of a session that follows another', () => {
  const run = 'run-1' as RunId
  /** What is resident is that of the one before. */
  const opened = (adopted = candidateOf('alpha')): WorkSnapshot =>
    ({
      session: access.session,
      definition: { name: 'alpha', adopted },
      creation: { workspace: null, workspaceAttachment: null },
      run: { kind: 'terminal', terminal: { run: 'run-0', outcome: 'handed-off' } },
      declarations: [],
      ...KEPT,
      adoptsAnew: true,
    }) as unknown as WorkSnapshot

  it('adopts the residents of its definition whole, and none where the definition names none', async () => {
    const coding = await sourceOn(deployed(CODING))
    const whole = await coding.source.forRun(access, { work: opened(), run })
    if (!('ok' in whole) || whole.ok.kind !== 'adopt') throw new Error(JSON.stringify(whole))
    const names = whole.ok.residentAdoption?.residents.map(item => item.capability)
    expect(names).toEqual(['Files', 'Shell'])
    const plain = await sourceOn(deployed(brought('alpha')), { tools: 'absent' })
    expect(await plain.source.forRun(access, { work: opened(), run })).toEqual({
      ok: {
        kind: 'adopt',
        candidate: candidateOf('alpha'),
        residentAdoption: { residents: [], keys: [] },
      },
    })
  })

  it('goes on with what the one before stood at while its definition cannot be told, and waits when that is gone too', async () => {
    const { source } = await sourceOn(deployed(CODING), { tools: 'absent' })
    const kept = await source.forRun(access, { work: opened(), run })
    expect(kept).toMatchObject({ ok: { kind: 'keep', reason: expect.stringContaining('alpha') } })
    const { adoptsAnew: _anew, ...ordinary } = opened()
    expect(await source.forRun(access, { work: ordinary, run })).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })
})

describe('a mapping that names no resident tool', () => {
  it('gives no residents and reads no Tool service: the tree has no tool rows at all', async () => {
    const { source } = await sourceOn(deployed(brought('alpha')), { tools: 'absent' })
    const initial = initialOf(await prepare(source, createCommand('alpha')))
    expect(initial['newResidents']).toEqual([])
    expect(initial['residentBindings']).toEqual([])
  })

  it('references that are not resident name no resident', async () => {
    const config = deployed(withReferences('alpha', [toolRef('Files', false)]))
    const { source, mappings } = await sourceOn(config, { tools: 'absent' })
    expect(await residentsOf(mappings)).toBeUndefined()
    expect(initialOf(await prepare(source, createCommand('alpha')))['newResidents']).toEqual([])
  })
})

describe('the mapping table', () => {
  it('copies the resident references of the definition into the entry, in order, with their categories', async () => {
    const config = deployed(
      withReferences('alpha', [
        toolRef('Files'),
        { capability: { category: 'skill', name: 'tidy-notes' }, resident: true },
        { capability: { category: 'mcp', name: 'deepwiki' }, resident: true },
        toolRef('Shell'),
        { capability: { category: 'skill', name: 'other' }, resident: false },
      ]),
    )
    expect(await residentsOf(readingOf(config))).toEqual([
      { category: 'tool', name: 'Files' },
      { category: 'skill', name: 'tidy-notes' },
      { category: 'mcp', name: 'deepwiki' },
      { category: 'tool', name: 'Shell' },
    ])
  })

  it.each(['Tool', 'AgentDefinition'])(
    'keeps nothing resident for a reference of category %s, which cannot be resident',
    async category => {
      const config = deployed(
        withReferences('alpha', [
          { capability: { category, name: 'Files' }, resident: true },
          toolRef('Shell'),
        ]),
      )
      expect(await residentsOf(readingOf(config))).toEqual([{ category: 'tool', name: 'Shell' }])
    },
  )

  it('takes in every official tool and skill of the moment for a definition that inherits them, after what it names', async () => {
    const inherits = brought('alpha', {
      references: [toolRef('Shell')],
      inherit: { from: 'official', categories: ['tool', 'skill'], resident: true },
    })
    const others = ['tool/Web', 'skill/tidy', 'tool/Shell', 'tool/Files', 'mcp/docs'].map(each => {
      const [category = '', name = ''] = each.split('/')
      return { category, name }
    })
    expect(await residentsOf(readingOf([inherits], { others }))).toEqual([
      { category: 'tool', name: 'Shell' },
      { category: 'skill', name: 'tidy' },
      { category: 'tool', name: 'Files' },
      { category: 'tool', name: 'Web' },
    ])
  })

  const takesIn = (...names: readonly string[]) =>
    brought('alpha', {
      references: names.map(name => toolRef(name)),
      inherit: { from: 'tenant', categories: ['tool', 'skill', 'mcp'], resident: true },
    })
  const TAKES_IN = takesIn('Shell')

  it('takes in what the tenant and its organization hold in force, and nothing official or switched off', async () => {
    const held = [
      'tenant/skill/tidy',
      'organization/skill/audit',
      'tenant/skill/audit',
      'tenant/skill/off!',
      'tenant/mcp/records',
      'tenant/tool/Fax',
      'tenant/tool/Shell',
      'tenant/AgentDefinition/writer',
    ]
    const others = [
      { category: 'tool', name: 'Shell' },
      { category: 'tool', name: 'Web' },
    ]
    const reading = readingOf([TAKES_IN], { others, layers: async () => holding(held) })
    expect(await residentsOf(reading)).toEqual([
      { category: 'tool', name: 'Shell' },
      { category: 'mcp', name: 'records', spare: true },
      { category: 'skill', name: 'audit', spare: true },
      { category: 'skill', name: 'tidy', spare: true },
      { category: 'tool', name: 'Fax', spare: true },
    ])
  })

  it('cannot be read while what the tenant holds cannot: it is not taken for holding nothing', async () => {
    const cannot = (what: string) => ({
      kind: 'unavailable',
      diagnostic: `the definition alpha inherits every tenant ${what}, and those cannot be read now`,
    })
    const at = (layers: () => Promise<ReturnType<typeof holding> | undefined>) =>
      readingOf([TAKES_IN], { layers }).brought(access.tenant, 'alpha')
    expect(await at(async () => undefined)).toEqual(cannot('tool'))
    expect(await at(async () => holding([], 'mcp'))).toEqual(cannot('mcp'))
    expect((await at(async () => holding([])))?.kind).toBe('found')
  })

  it('takes in the rest where the deployment has no such category, and waits while that cannot be told', async () => {
    const layers = async () => holding(['tenant/skill/tidy'], 'mcp')
    expect(await residentsOf(readingOf([TAKES_IN], { layers, absent: ['mcp'] }))).toEqual([
      { category: 'tool', name: 'Shell' },
      { category: 'skill', name: 'tidy', spare: true },
    ])
    const contested = readingOf([TAKES_IN], { layers, unread: ['mcp'] })
    expect(await contested.brought(access.tenant, 'alpha')).toMatchObject({ kind: 'unavailable' })
  })

  it('starts the session without a tool of the tenant that cannot be used, and not without one it names', async () => {
    const without = await sourceOn([TAKES_IN], { held: ['tenant/tool/Fax'] })
    const initial = initialOf(await prepare(without.source, createCommand('alpha')))
    expect((initial['newResidents'] as Plain[]).map(item => item['capability'])).toEqual(['Shell'])
    const { source } = await sourceOn([takesIn('Shell', 'Fax')], { held: ['tenant/tool/Fax'] })
    expect(await prepare(source, createCommand('alpha'))).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it.each(['tool', 'skill'])(
    'cannot be read while the official %s category it inherits cannot: a session with none of them is not made',
    async category => {
      const inherits = brought('alpha', {
        inherit: { from: 'official', categories: ['tool', 'skill'], resident: true },
      })
      const names = brought('beta', { references: [toolRef('Shell')] })
      const reading = readingOf([inherits, names], { unread: [category] })
      expect(await reading.brought(access.tenant, 'alpha')).toEqual({
        kind: 'unavailable',
        diagnostic: `the definition alpha inherits every official ${category}, and those cannot be read now`,
      })
      expect((await reading.brought(access.tenant, 'beta'))?.kind).toBe('found')
    },
  )
})
