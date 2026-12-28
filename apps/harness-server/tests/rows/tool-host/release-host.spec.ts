import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import {
  environmentNeedSchemaRef,
  type EnvironmentNeedProjection,
} from '@omne-harness/execution-environment-contract'
import { fail } from '@omne-harness/operation-result'
import { defineSchema, type SchemaProvider, type SchemaRef } from '@omne-harness/schema-provider'
import {
  toolBindingsKey,
  toolGenerationsKey,
  type ToolGenerations,
} from '@omne-harness/tool-cordis-contract/cordis'
import type { ToolBindingRegistry, ToolAuthority } from '@omne-harness/tool-contract/provider'
import { filesToolModule, shellToolModule } from '@omne-harness/tool-definitions'
import {
  closeEnvironmentSchemaProvider,
  createEnvironmentSchemaProvider,
} from '../../../src/entry/schema-domain.ts'
import { standOfficialTool } from '../../../src/entry/official-tools.ts'
import {
  releaseDefinitionOf,
  rememberReleaseDefinition,
  releaseOf,
} from '../../../src/entry/tool-release.ts'
import { governanceOf } from '../../../src/entry/tool-release-manifest.ts'
import { toolBindingsRow } from '../../../src/rows/tool-bindings/index.ts'
import { createToolHostPlugin } from '../../../src/rows/tool-host/index.ts'
import {
  checkEnvironmentNeed,
  releaseAuthorInput,
  type ReleaseAuthorOptions,
} from '../../../src/rows/tool-host/release-author.ts'
import { deriveDefinition, judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import { got } from '../../entry/support.ts'
import { sessionWorkIssuerOf } from '../../../src/entry/principals.ts'
import { fixtureTenant, okOf } from '../../entry/support.ts'
import {
  TEST_CONSTRUCTION,
  authorityOf,
  entryOf,
  packageCopy,
  releaseFixture,
  releaseFrom,
  tree,
  type ReleaseFixture,
} from './support.ts'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

type Host = ReleaseFixture &
  Readonly<{
    generations: ToolGenerations<unknown, unknown, never>
    registry: ToolBindingRegistry<unknown, unknown, never>
  }>

async function host(
  options: Readonly<{
    fixture?: ReleaseFixture
    construction?: unknown
  }> &
    ReleaseAuthorOptions = {},
): Promise<Host> {
  const fixture = options.fixture ?? (await releaseFixture())
  await fixture.root.plugin(toolBindingsRow)
  const { schemaProvider, environmentNeed } = options
  await fixture.root.plugin(
    createToolHostPlugin({
      ...(schemaProvider === undefined ? {} : { schemaProvider }),
      ...(environmentNeed === undefined ? {} : { environmentNeed }),
    }),
    options.construction === undefined ? {} : { construction: options.construction },
  )
  return {
    ...fixture,
    generations: got(fixture.root.get(toolGenerationsKey), 'toolGenerations') as never,
    registry: got(fixture.root.get(toolBindingsKey), 'toolBindings') as never,
  }
}

const SYSTEM = { scope: 'system' } as const
const names = (app: Host) =>
  okOf(app.registry.snapshot(SYSTEM), 'snapshot').map(row => row.key.asset.name)

describe('tool-host: ensureLoaded of the release authors', () => {
  it('loads Shell and Files on the production path: the real environmentNeedSchemaRef through the schema-provider, snapshot and operator values', async () => {
    const app = await host({ construction: TEST_CONSTRUCTION })
    for (const name of ['Shell', 'Files']) {
      const loaded = await app.generations.ensureLoaded({
        authority: authorityOf(app.manifest, name),
        access: SYSTEM,
      })
      expect(loaded).toMatchObject({ ok: { state: 'loaded' } })
    }
    expect(names(app).sort()).toEqual(['Files', 'Shell'])
  })

  it('retains only verified plain release definitions after the live contributor unloads', async () => {
    const app = await host({ construction: TEST_CONSTRUCTION })
    const authority = authorityOf(app.manifest, 'Files')
    expect(releaseDefinitionOf(app.root, 'Files')).toBeUndefined()
    expect(await app.generations.ensureLoaded({ authority, access: SYSTEM })).toHaveProperty('ok')
    const known = releaseDefinitionOf(app.root, 'Files')
    expect(known?.name).toBe('Files')
    if (known === undefined) throw new Error('missing known definition')
    expect(known).not.toHaveProperty('executor')
    const current = releaseOf(app.root)
    if (current.kind !== 'trusted') throw new Error('missing release')
    expect(rememberReleaseDefinition(app.root, 'other-generation', known)).toBe(false)
    expect(
      rememberReleaseDefinition(app.root, current.generation, { ...known, description: 'forged' }),
    ).toBe(false)
    expect(
      await app.generations.unload({ key: { layer: authority.layer, asset: authority.asset } }),
    ).toHaveProperty('ok')
    expect(names(app)).toEqual([])
    expect(releaseDefinitionOf(app.root, 'Files')).toBe(known)
    expect(Object.isFrozen(known)).toBe(true)
  })

  it('loads what an official Plugin brings on the scope of that Plugin, and for nobody while it is not there', async () => {
    const app = await host({ construction: TEST_CONSTRUCTION })
    const authority = authorityOf(app.manifest, 'Goal')
    const load = () => app.generations.ensureLoaded({ authority, access: SYSTEM })
    expect(await load()).toHaveProperty('failure.kind', 'denied')
    const brought = {
      name: 'brings-goal',
      apply: (ctx: Context) => standOfficialTool(ctx, 'Goal', (_ctx, _call, scope) => scope),
    }
    for (let time = 0; time < 2; time += 1) {
      const plugin = app.root.plugin(brought)
      await plugin
      expect(await load()).toMatchObject({ ok: { state: 'loaded' } })
      expect(names(app)).toEqual(['Goal'])
      await plugin.dispose()
      expect(names(app)).toEqual([])
      expect(await load()).toHaveProperty('failure.kind', 'denied')
    }
  })

  it('loads nothing from a tampered tool-definitions copy', async () => {
    const tampered = await packageCopy(true)
    cleanups.push(tampered.remove)
    const app = await host({
      fixture: await releaseFixture(releaseFrom(tampered.root)),
      construction: TEST_CONSTRUCTION,
    })
    const loaded = await app.generations.ensureLoaded({
      authority: authorityOf(app.manifest, 'Shell'),
      access: SYSTEM,
    })
    expect(loaded).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(names(app)).toEqual([])
  })

  it('answers unavailable and loads nothing without the operator construction', async () => {
    const app = await host()
    const loaded = await app.generations.ensureLoaded({
      authority: authorityOf(app.manifest, 'Files'),
      access: SYSTEM,
    })
    expect(loaded).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(names(app)).toEqual([])
  })

  const unloadable: SchemaRef<EnvironmentNeedProjection> = defineSchema({
    id: 'execution-environment.environment-need',
    load: () => Promise.reject(new Error('schema load failure')),
  })
  const closed = createEnvironmentSchemaProvider()
  closeEnvironmentSchemaProvider(closed)
  it.each<[string, Partial<ReleaseAuthorOptions>]>([
    ['cannot load the schema', { environmentNeed: unloadable }],
    ['is closed', { schemaProvider: closed }],
  ])('fails closed and loads nothing when the schema-provider %s', async (_, options) => {
    const app = await host({ construction: TEST_CONSTRUCTION, ...options })
    const loaded = await app.generations.ensureLoaded({
      authority: authorityOf(app.manifest, 'Shell'),
      access: SYSTEM,
    })
    expect(loaded).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(names(app)).toEqual([])
  })

  it('denies a tenant access: only the release registrant may register an official author', async () => {
    const app = await host({ construction: TEST_CONSTRUCTION })
    const tenant = fixtureTenant('a')
    const principal = okOf(sessionWorkIssuerOf(app.env)({ tenant, session: 'ses-1' }), 'issue')
    const loaded = await app.generations.ensureLoaded({
      authority: authorityOf(app.manifest, 'Shell'),
      access: { principal, tenant },
    })
    expect(loaded).toEqual(fail({ kind: 'denied' }))
    expect(names(app)).toEqual([])
  })
})

describe('tool-host: the release source and loader input', () => {
  async function input(construction: unknown = TEST_CONSTRUCTION) {
    const fixture = await releaseFixture()
    const app = await host({ fixture, construction: TEST_CONSTRUCTION })
    return {
      app,
      parts: releaseAuthorInput(app.root, construction as never),
    }
  }

  it('resolves the fixed module of the snapshot, whatever else the authority names', async () => {
    const { app, parts } = await input()
    const resolved = okOf(
      await parts.source.resolve(authorityOf(app.manifest, 'Shell')),
      'resolve Shell',
    )
    expect(resolved.module).toBe(shellToolModule)
    expect(resolved.context.access).toBe(app.registrant)
    expect(resolved.context.services).toEqual({})
    expect(resolved.config.settings).toEqual(entryOf(app.manifest, 'Shell').settings)
    const elsewhere: ToolAuthority = {
      ...authorityOf(app.manifest, 'Shell'),
      asset: {
        name: '../../node_modules/evil',
        adoption: authorityOf(app.manifest, 'Shell').asset.adoption,
      },
    }
    expect(await parts.source.resolve(elsewhere)).toEqual(fail({ kind: 'denied' }))
  })

  it('answers unavailable from the source when the operator layer has no value for the author', async () => {
    const { app, parts } = await input({ Shell: TEST_CONSTRUCTION.Shell })
    expect(await parts.source.resolve(authorityOf(app.manifest, 'Files'))).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('the loader answers invalid when the definition digest or the settings adoption differs', async () => {
    const { app, parts } = await input()
    const entry = entryOf(app.manifest, 'Files')
    const authority = authorityOf(app.manifest, 'Files')
    const load = (overrides: object) =>
      parts.loaderFor(authority).load({
        ...app.registrant,
        asset: governanceOf(entry),
        settings: entry.settings,
        module: filesToolModule as never,
        services: {},
        ...overrides,
      })
    expect(await load({})).toMatchObject({ ok: { key: { asset: { name: 'Files' } } } })
    expect(
      await load({ asset: { ...governanceOf(entry), requiredCapabilities: ['extra'] } }),
    ).toMatchObject({ failure: { kind: 'invalid', field: 'definition' } })
    expect(await load({ settings: { ...entry.settings, digest: 'x' } })).toMatchObject({
      failure: { kind: 'invalid', field: 'settings' },
    })
  })

  it('binds the loader to the release module: another executor is invalid and nothing is registered', async () => {
    const { app, parts } = await input()
    const entry = entryOf(app.manifest, 'Files')
    const forged = {
      ...filesToolModule,
      executor: {
        ...filesToolModule.executor,
        revision: '999',
        digest: `sha256:${'e'.repeat(64)}`,
      },
    }
    const answer = await parts.loaderFor(authorityOf(app.manifest, 'Files')).load({
      ...app.registrant,
      asset: governanceOf(entry),
      settings: entry.settings,
      module: forged as never,
      services: {},
    })
    expect(answer).toMatchObject({ failure: { kind: 'invalid', field: 'module' } })
    expect(names(app)).toEqual([])
    const loaded = await app.generations.ensureLoaded({
      authority: authorityOf(app.manifest, 'Files'),
      access: SYSTEM,
    })
    expect(loaded).toMatchObject({ ok: { state: 'loaded' } })
  })

  it('runs the fixed release module, never a createAuthor that the caller hands in', async () => {
    const { app, parts } = await input()
    const entry = entryOf(app.manifest, 'Files')
    let called = 0
    const impostor = {
      executor: filesToolModule.executor,
      createAuthor: (construction: never) => {
        called += 1
        return shellToolModule.createAuthor(construction)
      },
    }
    const answer = await parts.loaderFor(authorityOf(app.manifest, 'Files')).load({
      ...app.registrant,
      asset: governanceOf(entry),
      settings: entry.settings,
      module: impostor as never,
      services: {},
    })
    expect(called).toBe(0)
    expect(answer).toMatchObject({ ok: { executor: filesToolModule.executor } })
  })

  it('records no rejection: the promise rejects, so the coordinator answers unavailable', async () => {
    const { app, parts } = await input()
    await expect(
      parts.recordRejection(authorityOf(app.manifest, 'Shell'), 'reason'),
    ).rejects.toThrow(/no durable rejection/)
  })

  it('the construction handed to the author is the operator value', async () => {
    const { app, parts } = await input()
    const resolved = okOf(await parts.source.resolve(authorityOf(app.manifest, 'Files')), 'resolve')
    expect(resolved.config.construction).toEqual(tree(TEST_CONSTRUCTION.Files))
  })
})

describe('tool-host: the environment declaration through the schema-provider', () => {
  const check = () => ({
    provider: createEnvironmentSchemaProvider() satisfies SchemaProvider,
    schema: environmentNeedSchemaRef,
  })
  async function shellDefinition(): Promise<ToolDefinition> {
    const fixture = await releaseFixture()
    const created = okOf(shellToolModule.createAuthor(tree(TEST_CONSTRUCTION.Shell)), 'author')
    return okOf(
      judgeToolDefinition(
        deriveDefinition(governanceOf(entryOf(fixture.manifest, 'Shell')), created.facts),
      ),
      'definition',
    )
  }
  const withEnvironment = (definition: ToolDefinition, value: unknown): ToolDefinition => {
    const environment = definition.declarations.environment
    if (environment === null) throw new Error('fixture: Shell declares an environment')
    return {
      ...definition,
      declarations: {
        ...definition.declarations,
        environment: { ...environment, value: tree(value) },
      },
    }
  }

  it('passes the declaration the author makes', async () => {
    expect(await checkEnvironmentNeed(await shellDefinition(), check())).toEqual({ ok: undefined })
  })

  it('answers invalid when one field of the declaration is broken', async () => {
    const definition = withEnvironment(await shellDefinition(), {
      facilities: ['command', 'terminal'],
      isolation: [],
      layers: ['cloud'],
    })
    expect(await checkEnvironmentNeed(definition, check())).toMatchObject({
      failure: { kind: 'invalid', field: 'environment' },
    })
  })

  it('answers invalid for an environment declaration under another adoption', async () => {
    const definition = await shellDefinition()
    const environment = definition.declarations.environment
    if (environment === null) throw new Error('fixture: Shell declares an environment')
    const other: ToolDefinition = {
      ...definition,
      declarations: {
        ...definition.declarations,
        environment: { ...environment, adoption: { ...environment.adoption, revision: '2' } },
      },
    }
    expect(await checkEnvironmentNeed(other, check())).toMatchObject({
      failure: { kind: 'invalid' },
    })
  })
})
