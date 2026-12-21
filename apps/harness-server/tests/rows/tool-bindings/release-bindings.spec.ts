import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolConsumerProfile, ToolDefinition } from '@omne-harness/tool-contract'
import {
  deriveDefinition,
  judgeToolDefinition,
  type ToolStartAuthority,
} from '@omne-harness/tool-contract/provider'
import {
  ToolStartAuthorityService,
  toolBindingsKey,
  toolCatalogKey,
} from '@omne-harness/tool-cordis-contract/cordis'
import { browserToolModule } from '@omne-harness/browser-tools'
import {
  filesToolModule,
  screenToolModule,
  shellToolModule,
} from '@omne-harness/tool-definitions'
import { notificationsToolModule } from '@omne-harness/notification-tools'
import { canvasToolModule } from '@omne-harness/canvas-tools'
import {
  personCallIssuerOf,
  principalIssuer,
  sessionWorkIssuerOf,
} from '../../../src/entry/principals.ts'
import { createToolReleaseEntries } from '../../../src/entry/tool-release.ts'
import { governanceOf } from '../../../src/entry/tool-release-manifest.ts'
import { createReleaseAvailability } from '../../../src/rows/tool-bindings/availability.ts'
import {
  startAuthorityProxy,
  toolBindingsRow,
  bundleScope,
  bundleSettle,
} from '../../../src/rows/tool-bindings/index.ts'
import { recordHostOffers } from '../../../src/rows/execution-host/offers.ts'
import { toolRuntimeHolder, type ToolRuntimeBundle } from '../../../src/rows/tool-runtime/holder.ts'
import { StubService } from '../../../src/s0/stub-plugin.ts'
import { fixtureEnv, fixtureTenant, got, okOf } from '../../entry/support.ts'
import { TEST_CONSTRUCTION, entryOf, releaseFixture, tree } from '../tool-host/support.ts'

async function judged() {
  const fixture = await releaseFixture()
  const tenant = fixtureTenant('a')
  const principal = okOf(sessionWorkIssuerOf(fixture.env)({ tenant, session: 'ses-1' }), 'issue')
  const entry = entryOf(fixture.manifest, 'Shell')
  const created = okOf(shellToolModule.createAuthor(tree(TEST_CONSTRUCTION.Shell)), 'author')
  const definition = okOf(
    judgeToolDefinition(deriveDefinition(governanceOf(entry), created.facts)),
    'definition',
  )
  const consumer: ToolConsumerProfile = {
    capabilities: fixture.manifest.consumer.capabilities,
    conversion: null,
    attachmentAccess: fixture.manifest.consumer.attachmentAccess,
  }
  const availability = createReleaseAvailability(fixture.root)
  const files = okOf(filesToolModule.createAuthor(tree(TEST_CONSTRUCTION.Files)), 'author')
  const filesDefinition = okOf(
    judgeToolDefinition(
      deriveDefinition(governanceOf(entryOf(fixture.manifest, 'Files')), files.facts),
    ),
    'definition',
  )
  const judge = (overrides: object = {}) =>
    availability.judge({
      principal,
      tenant,
      definition,
      command: null,
      layer: { kind: 'official' },
      consumer,
      ...overrides,
    })
  const store = () =>
    fixture.root.plugin({
      name: 'store',
      apply: (ctx: Context) => void new StubService(ctx, 'toolMediaStore', 'media', {}),
    })
  const open = () => judge({ definition: filesDefinition, command: 'open' })
  return {
    fixture,
    tenant,
    principal,
    definition,
    consumer,
    judge,
    store,
    open,
    filesDefinition,
  }
}

describe('tool-bindings: availability from verified sources only', () => {
  it('allows a release definition for a verified session work principal and the confirmed text consumer', async () => {
    const { judge } = await judged()
    expect(await judge()).toEqual(
      succeed({
        qualification: 'allowed',
        dependencies: [
          { name: 'facility:command', available: false },
          { name: 'facility:terminal', available: false },
        ],
        inputCompatible: true,
        outputCompatible: true,
        attachmentsReadable: true,
        productsStorable: true,
      }),
    )
  })

  it('gives the Notifications tool its two capabilities as dependencies, each there only while its service is', async () => {
    const { fixture, judge } = await judged()
    const created = okOf(
      notificationsToolModule.createAuthor(tree(TEST_CONSTRUCTION.Notifications)),
      'author',
    )
    const definition = okOf(
      judgeToolDefinition(
        deriveDefinition(governanceOf(entryOf(fixture.manifest, 'Notifications')), created.facts),
      ),
      'definition',
    )
    const dependencies = async () => okOf(await judge({ definition }), 'judge').dependencies
    expect(await dependencies()).toEqual([
      { name: 'notification.read', available: false },
      { name: 'notification.write', available: false },
    ])
    const inbox = fixture.root.plugin({
      name: 'inbox',
      apply: (ctx: Context) => void new StubService(ctx, 'notificationInbox', 'notification', {}),
    })
    await inbox
    expect(await dependencies()).toEqual([
      { name: 'notification.read', available: true },
      { name: 'notification.write', available: false },
    ])
    await fixture.root.plugin({
      name: 'sending',
      apply: (ctx: Context) => void new StubService(ctx, 'notificationSending', 'notification', {}),
    })
    expect((await dependencies()).map(dependency => dependency.available)).toEqual([true, true])
    await inbox.dispose()
    expect((await dependencies()).map(dependency => dependency.available)).toEqual([false, true])
  })

  it('gives the Canvas tool one capability, there only while the canvas is', async () => {
    const { fixture, judge } = await judged()
    const created = okOf(canvasToolModule.createAuthor(tree(TEST_CONSTRUCTION.Canvas)), 'author')
    const definition = okOf(
      judgeToolDefinition(
        deriveDefinition(governanceOf(entryOf(fixture.manifest, 'Canvas')), created.facts),
      ),
      'definition',
    )
    const dependencies = async () => okOf(await judge({ definition }), 'judge').dependencies
    expect(await dependencies()).toEqual([{ name: 'canvas.arrangement', available: false }])
    const canvas = fixture.root.plugin({
      name: 'canvas',
      apply: (ctx: Context) => void new StubService(ctx, 'canvas' as never, 'canvas', {}),
    })
    await canvas
    expect(await dependencies()).toEqual([{ name: 'canvas.arrangement', available: true }])
    await canvas.dispose()
    expect(await dependencies()).toEqual([{ name: 'canvas.arrangement', available: false }])
  })

  it('answers unavailable for consumer material the release has not confirmed', async () => {
    const { judge, consumer } = await judged()
    const strange: ToolConsumerProfile = {
      ...consumer,
      capabilities: { ...consumer.capabilities, digest: `sha256:${'3'.repeat(64)}` },
    }
    expect(await judge({ consumer: strange })).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(
      await judge({ consumer: { ...consumer, conversion: consumer.capabilities } }),
    ).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('denies qualification for a definition that is not in the snapshot', async () => {
    const { judge, definition } = await judged()
    const other: ToolDefinition = { ...definition, description: 'changed' }
    expect(await judge({ definition: other })).toMatchObject({
      ok: { qualification: 'denied', outputCompatible: false, attachmentsReadable: false },
    })
  })

  it('denies qualification for a release definition at a non-official layer', async () => {
    const { judge, tenant } = await judged()
    expect(await judge({ layer: { kind: 'tenant', tenant } })).toMatchObject({
      ok: { qualification: 'denied', outputCompatible: false, attachmentsReadable: false },
    })
  })

  it('a command that adds no modality is judged as the tool, whether or not the store is there', async () => {
    const { judge, filesDefinition } = await judged()
    for (const command of ['read', null])
      expect(await judge({ definition: filesDefinition, command })).toMatchObject({
        ok: { qualification: 'allowed', outputCompatible: true, productsStorable: true },
      })
  })

  it('a person calling for their own account may call a command that hands media back without the store', async () => {
    const { judge, fixture, tenant, filesDefinition } = await judged()
    const person = personCallIssuerOf(fixture.env)(tenant)
    expect(
      await judge({ principal: person, definition: filesDefinition, command: 'open' }),
    ).toMatchObject({ ok: { qualification: 'allowed', productsStorable: true } })
  })

  it('a command that hands media back, with no store of products: unstorable', async () => {
    const { open } = await judged()
    expect(await open()).toMatchObject({
      ok: { qualification: 'allowed', outputCompatible: true, productsStorable: false },
    })
  })

  it('with the store there, a command that hands media back may be called whatever the model takes: the request notes what it cannot read (C9)', async () => {
    const { open, store } = await judged()
    await store()
    expect(await open()).toMatchObject({
      ok: { qualification: 'allowed', outputCompatible: true, productsStorable: true },
    })
  })

  it('the store leaving makes the command unstorable again, at the next question', async () => {
    const { open, store } = await judged()
    const installed = await store()
    expect(await open()).toMatchObject({ ok: { productsStorable: true } })
    await installed.dispose()
    expect(await open()).toMatchObject({ ok: { productsStorable: false } })
  })

  it('Screen needs the host to offer the screen: its capability is there only while the host row offers it', async () => {
    const { fixture, judge } = await judged()
    const created = okOf(screenToolModule.createAuthor(tree(TEST_CONSTRUCTION.Screen)), 'author')
    const definition = okOf(
      judgeToolDefinition(
        deriveDefinition(governanceOf(entryOf(fixture.manifest, 'Screen')), created.facts),
      ),
      'definition',
    )
    const capability = async () =>
      okOf(await judge({ definition }), 'judge').dependencies.find(
        dependency => dependency.name === 'screen.read',
      )
    expect(await capability()).toEqual({ name: 'screen.read', available: false })
    const without = fixture.root.plugin({
      name: 'host-without-screen',
      apply: (ctx: Context) => recordHostOffers(ctx, ['files', 'command', 'terminal']),
    })
    await without
    expect(await capability()).toEqual({ name: 'screen.read', available: false })
    await without.dispose()
    const host = fixture.root.plugin({
      name: 'host-with-screen',
      apply: (ctx: Context) => recordHostOffers(ctx, ['files', 'command', 'terminal', 'screen']),
    })
    await host
    expect(await capability()).toEqual({ name: 'screen.read', available: true })
    await host.dispose()
    expect(await capability()).toEqual({ name: 'screen.read', available: false })
  })

  it('Browser needs the host to offer the browser: its capability is there only while the host row offers it', async () => {
    const { fixture, judge } = await judged()
    const created = okOf(browserToolModule.createAuthor(tree(TEST_CONSTRUCTION.Browser)), 'author')
    const definition = okOf(
      judgeToolDefinition(
        deriveDefinition(governanceOf(entryOf(fixture.manifest, 'Browser')), created.facts),
      ),
      'definition',
    )
    const capability = async () =>
      okOf(await judge({ definition }), 'judge').dependencies.find(
        dependency => dependency.name === 'browser.use',
      )
    expect(await capability()).toEqual({ name: 'browser.use', available: false })
    const without = fixture.root.plugin({
      name: 'host-without-browser',
      apply: (ctx: Context) => recordHostOffers(ctx, ['files', 'command', 'terminal', 'screen']),
    })
    await without
    expect(await capability()).toEqual({ name: 'browser.use', available: false })
    await without.dispose()
    const host = fixture.root.plugin({
      name: 'host-with-browser',
      apply: (ctx: Context) => recordHostOffers(ctx, ['files', 'command', 'terminal', 'browser']),
    })
    await host
    expect(await capability()).toEqual({ name: 'browser.use', available: true })
    await host.dispose()
    expect(await capability()).toEqual({ name: 'browser.use', available: false })
  })

  it('answers unavailable for an unverified principal and for another tenant', async () => {
    const { judge, principal } = await judged()
    expect(await judge({ principal: { ...principal } })).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    expect(await judge({ tenant: fixtureTenant('b') })).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  it('answers unavailable when the principal verifier is absent', async () => {
    const { fixture, judge, principal, tenant, definition, consumer } = await judged()
    expect(await judge()).toMatchObject({ ok: { qualification: 'allowed' } })
    const bare = fixtureEnv([principalIssuerKey])
    const entries = createToolReleaseEntries()
    await bare.install(principalIssuer)
    await bare.install(entries.registrant)
    await bare.install(entries.authority)
    expect(bare.root.get(principalVerifierKey)).toBeUndefined()
    expect(fixture.root.get(principalVerifierKey)).toBeDefined()
    const answer = await createReleaseAvailability(bare.root).judge({
      principal,
      tenant,
      definition,
      command: null,
      layer: { kind: 'official' },
      consumer,
    })
    expect(answer).toMatchObject({ failure: { kind: 'unavailable' } })
  })
})

describe('tool-bindings: the start authority proxy and the bundle author execution', () => {
  const call = { principal: null, tenant: fixtureTenant('a'), call: 'call-1' } as never

  it('answers unavailable without a provider and for a double that is not the contract service', async () => {
    const root = new Context()
    const proxy = startAuthorityProxy(root)
    expect(await proxy.inspect(call)).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'toolStartAuthority' },
    })
    await root.plugin({
      name: 'double',
      apply: (ctx: Context) => {
        new StubService(ctx, 'toolStartAuthority', 'tool-records', {})
      },
    })
    expect(root.get('toolStartAuthority')).toBeInstanceOf(StubService)
    expect(await proxy.consume(call)).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('answers started only after the gate lets the effect leave, and unknown when the gate refuses', async () => {
    const root = new Context()
    const started = succeed({ kind: 'started' as const, acceptance: {} as never })
    const notStarted = succeed({ kind: 'not-started' as const, exclusion: {} as never })
    let answer: typeof started | typeof notStarted = started
    class Provider extends ToolStartAuthorityService<unknown> {
      readonly exclude: ToolStartAuthority<unknown>['exclude'] = async () => fail({} as never)
      readonly prepare: ToolStartAuthority<unknown>['prepare'] = async () => fail({} as never)
      readonly consume: ToolStartAuthority<unknown>['consume'] = async () => answer
      readonly inspect: ToolStartAuthority<unknown>['inspect'] = async () => answer
      readonly invalidate: ToolStartAuthority<unknown>['invalidate'] = async () => fail({} as never)
    }
    await root.plugin({ name: 'provider', apply: (ctx: Context) => void new Provider(ctx) })
    const asked: unknown[] = []
    let refuse = false
    let open: () => void = () => undefined
    const proxy = startAuthorityProxy(root, scope => {
      asked.push(scope)
      if (refuse) return Promise.reject(new Error('not on disk'))
      return new Promise<void>(resolve => (open = resolve))
    })
    let settled = false
    const consumed = proxy.consume(call).then(value => ((settled = true), value))
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    expect(asked[0]).toHaveProperty('tenant')
    expect(settled).toBe(false)
    open()
    expect(await consumed).toEqual(started)
    refuse = true
    for (const ask of [proxy.consume(call), proxy.inspect(call)])
      expect(await ask).toEqual({
        ok: { kind: 'unknown', diagnostic: 'what the start rests on is not on disk' },
      })
    answer = notStarted
    expect(await proxy.inspect(call)).toEqual(notStarted)
    expect(asked).toHaveLength(3)
  })

  it('reads the current provider on every call', async () => {
    const root = new Context()
    const proxy = startAuthorityProxy(root)
    const answer = fail({ kind: 'denied' as const, action: 'from-provider' })
    class Provider extends ToolStartAuthorityService<unknown> {
      readonly exclude: ToolStartAuthority<unknown>['exclude'] = async () => answer
      readonly prepare: ToolStartAuthority<unknown>['prepare'] = async () => answer
      readonly consume: ToolStartAuthority<unknown>['consume'] = async () => answer
      readonly inspect: ToolStartAuthority<unknown>['inspect'] = async () => answer
      readonly invalidate: ToolStartAuthority<unknown>['invalidate'] = async () => answer
    }
    const fiber = root.plugin({
      name: 'provider',
      apply: (ctx: Context) => {
        new Provider(ctx)
      },
    })
    await fiber
    expect(await proxy.prepare(call)).toEqual(answer)
    await fiber.dispose()
    expect(await proxy.prepare(call)).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('has no execution scope and no settlement while the run has no runtime bundle', async () => {
    const root = new Context()
    expect(() => bundleScope(root)(call)).toThrow(/unavailable/)
    expect(await bundleSettle(root)(call)).toMatchObject({
      failure: { kind: 'unavailable', dependency: 'toolRuntime' },
    })
  })

  it('hands scope and settle to the author execution of the run bundle, read on every call', async () => {
    const root = new Context()
    const scoped = { scope: 'from-bundle' }
    const settled = succeed({ kind: 'from-bundle' })
    const authorExecution = { scope: vi.fn(() => scoped), settle: vi.fn(async () => settled) }
    const scope = bundleScope(root)
    const settle = bundleSettle(root)
    toolRuntimeHolder(root).bundle = {
      value: { authorExecution } as unknown as ToolRuntimeBundle,
      configDigest: 'test',
    }
    expect(scope(call)).toBe(scoped)
    expect(await settle(call)).toBe(settled)
    expect(authorExecution.scope).toHaveBeenCalledWith(call)
    expect(authorExecution.settle).toHaveBeenCalledWith(call)
  })
})

describe('tool-bindings: one plugin, one fiber, two services', () => {
  it('provides toolBindings and toolCatalog from the same row fiber, and both leave with it', async () => {
    const fixture = await releaseFixture()
    const fiber = fixture.root.plugin(toolBindingsRow)
    await fiber
    const bindings = got(fixture.root.get(toolBindingsKey), 'toolBindings')
    const catalog = got(fixture.root.get(toolCatalogKey), 'toolCatalog')
    expect(Reflect.get(bindings, 'ctx').fiber).toBe(Reflect.get(catalog, 'ctx').fiber)
    await fiber.dispose()
    expect(fixture.root.get(toolBindingsKey)).toBeUndefined()
    expect(fixture.root.get(toolCatalogKey)).toBeUndefined()
  })
})
