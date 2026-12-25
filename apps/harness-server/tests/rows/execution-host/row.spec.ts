import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { mkdtemp, realpath, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  acquisitionRef,
  filesFacility,
  originRef,
  type EnvironmentProvider,
  type HostDevice,
  type ProviderAcquireInput,
} from '@omne-harness/execution-environment-contract'
import { ExecutionEnvironmentRegistry } from '@omne-harness/execution-environment-host-local/cordis'
import { hostObjectToken } from '@omne-harness/execution-environment-host-local'
import { createFakeBrowserBackend } from '@omne-harness/browser/testing'
import { ConfigError } from '../../../src/config-schema.ts'
import { createHostFilesRuntime } from '../../../src/host-files.ts'
import type { HostDeviceSource } from '../../../src/rows/execution-host/device-source.ts'
import {
  createExecutionHostBinding,
  systemSources,
} from '../../../src/rows/execution-host/index.ts'
import type { BrowserSource } from '../../../src/rows/browser/browser.ts'
import { browserDeviceSource } from '../../../src/rows/browser/device.ts'
import { hostOffers, hostSetAside } from '../../../src/rows/execution-host/offers.ts'
import { hostBrowserOffer } from '../../../src/rows/browser/browser.ts'
import { localityKey } from '../../../src/locality/index.ts'
import { rowDeclarationOf } from '../../../src/row.ts'

afterEach(() => vi.useRealTimers())

function acquisitionInput(
  provider: EnvironmentProvider,
  tenant: ProviderAcquireInput['tenant'],
  acquisition: string,
): ProviderAcquireInput {
  const scopeText = 'host-reload'
  function isScope(value: string): value is ProviderAcquireInput['scope']['ref'] {
    return value.length > 0
  }
  if (!isScope(scopeText)) throw new Error('invalid fixture scope')
  return {
    tenant,
    acquisition: acquisitionRef(acquisition),
    origin: originRef('call'),
    scope: { ref: scopeText },
    placement: {
      kind: 'placement',
      requirement: {
        allowedBindings: [{ kind: 'host_machine' }],
        facilities: ['files'],
        isolation: [],
      },
      binding: { kind: 'host_machine' },
      provider: { name: provider.name, generation: provider.generation, version: provider.version },
      continuity: { kind: 'not_guaranteed' },
      quotaDomain: provider.quotaDomain,
    },
    ledger: {
      closed: new AbortController().signal,
      plan: async () => 'recorded',
      permit: async () => 'confirmed',
      adopt: async () => 'confirmed',
      stopped: async () => 'recorded',
    },
  }
}

function fixtureTenant(account: string) {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: 'org_0123456789abcdefghjkmnpqrs', account }),
  )
  if (!parsed.ok) throw new Error('invalid fixture tenant')
  return parsed.value
}

it('keeps the maintenance field outside member config and requires native absolute roots', async () => {
  const runtime = createHostFilesRuntime({ diagnose: vi.fn() })
  try {
    const binding = createExecutionHostBinding(runtime, systemSources(process.pid))
    const root = process.platform === 'win32' ? 'C:/files' : '/files'
    const config = { stateDirectory: `${root}/state`, drainBoundMs: 7 }
    expect(binding.parseConfig(config)).toEqual({
      maintainIntervalMs: 60000,
      screen: true,
      stateDirectory: config.stateDirectory,
      devices: {},
      member: config,
    })
    expect(binding.parseConfig({ ...config, maintainIntervalMs: 23, screen: false })).toEqual({
      maintainIntervalMs: 23,
      screen: false,
      stateDirectory: config.stateDirectory,
      devices: {},
      member: config,
    })
    const executable = `${root}/Host.app/Contents/MacOS/Host`
    expect(binding.parseConfig({ ...config, browser: { executable } })).toMatchObject({
      devices: {
        browser: { executable, processes: 2, tabsPerTenant: 20, readCharsMax: 64_000 },
      },
      member: config,
    })
    expect(
      binding.parseConfig({
        ...config,
        browser: { executable, tabsPerTenant: 3, readCharsMax: 20_000 },
      }),
    ).toMatchObject({ devices: { browser: { tabsPerTenant: 3, readCharsMax: 20_000 } } })
    for (const browser of [
      { executable: 'relative/Host' },
      { executable, processes: 0 },
      { executable, processes: 1.5 },
      { executable, tabsPerTenant: 0 },
      { executable, tabsPerTenant: 1.5 },
      { executable, readCharsMax: 0 },
      { executable, readCharsMax: -1 },
      { executable, profile: 'shared' },
    ])
      expect(() => binding.parseConfig({ ...config, browser })).toThrow(
        'invalid execution-host configuration',
      )
    expect(() => binding.parseConfig({ ...config, screen: 'yes' })).toThrow(
      'invalid execution-host configuration',
    )
    for (const invalid of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() => binding.parseConfig({ ...config, maintainIntervalMs: invalid })).toThrow(
        'invalid execution-host configuration',
      )
    for (const invalid of [
      {},
      { ...config, filesScope: { read: root, write: root } },
      { ...config, stateDirectory: 'relative' },
      { ...config, extra: true },
    ])
      expect(() => binding.parseConfig(invalid)).toThrow('invalid execution-host configuration')
    expect(rowDeclarationOf(binding.plugin)).toMatchObject({
      row: 'execution-host',
      implementation: 'real',
      manifest: { provides: [] },
      lifecycle: { kind: 'none' },
    })
  } finally {
    await runtime.close()
  }
})

it('counts a tenant quota across workers through the locality while the row runs', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'app-host-quota-')))
  const runtime = createHostFilesRuntime({ diagnose: vi.fn() })
  const providers: EnvironmentProvider[] = []
  class Registry extends ExecutionEnvironmentRegistry<unknown> {
    protected override onRegisterProvider(provider: EnvironmentProvider) {
      providers.push(provider)
      return super.onRegisterProvider(provider)
    }
  }
  const limits: { name: string; count: (key: string) => number; withdrawn: boolean }[] = []
  let others = 64
  const root = new Context()
  try {
    await root.plugin(DynamisService)
    await root.plugin(Registry)
    root.provide(localityKey)
    root.set(localityKey, {
      limit(name: string, count: (key: string) => number) {
        const limit = { name, count, withdrawn: false }
        limits.push(limit)
        return { elsewhere: async () => others, withdraw: () => void (limit.withdrawn = true) }
      },
    } as never)
    const { plugin } = createExecutionHostBinding(runtime, systemSources(process.pid))
    const fiber = await root.plugin(plugin, { stateDirectory: directory, screen: false })
    await new Promise(done => setTimeout(done, 0))
    const provider = providers[0]
    if (provider === undefined) throw new Error('provider was not registered')
    const tenant = fixtureTenant('acc_0123456789abcdefghjkmnpqrv')
    const text = tenantCodec.encode(tenant)
    if (!text.ok) throw new Error('invalid fixture tenant')
    expect(await provider.acquire(acquisitionInput(provider, tenant, 'full'))).toEqual({
      kind: 'rejected',
      reason: 'quotaExceeded',
    })
    others = 63
    expect((await provider.acquire(acquisitionInput(provider, tenant, 'last'))).kind).toBe(
      'acquired',
    )
    const [limit] = limits
    expect([limits.length, limit?.name, limit?.count(text.value), limit?.count('')]).toEqual([
      1,
      'execution-host.unsettled',
      1,
      1,
    ])
    await fiber.dispose()
    expect(limit?.withdrawn).toBe(true)
  } finally {
    await runtime.close()
    await root.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

it('reuses the original acquisition history when a real Cordis factory row reloads', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'app-host-reload-')))
  const runtime = createHostFilesRuntime({ diagnose: vi.fn() })
  const providers: EnvironmentProvider[] = []
  class Registry extends ExecutionEnvironmentRegistry<unknown> {
    protected override onRegisterProvider(provider: EnvironmentProvider) {
      providers.push(provider)
      return super.onRegisterProvider(provider)
    }
  }
  const root = new Context()
  try {
    await root.plugin(DynamisService)
    await root.plugin(Registry)
    const { plugin } = createExecutionHostBinding(runtime, systemSources(process.pid))
    const config = { stateDirectory: directory }
    const first = await root.plugin(plugin, config)
    const old = providers[0]
    if (old === undefined) throw new Error('provider was not registered')
    const tenant = fixtureTenant('acc_0123456789abcdefghjkmnpqrs')
    const input = acquisitionInput(old, tenant, 'before-reload')
    const acquired = await old.acquire(input)
    if (acquired.kind !== 'acquired') throw new Error('expected acquisition')
    const files = acquired.lease.facility('files')
    if (files === undefined) throw new Error('expected files facility')
    const path = join(directory, 'inside.txt')
    await writeFile(path, 'kept')
    const read = await files.read({
      requestId: 'inside',
      access: { tenant, principal: 'fixture' },
      origin: input.origin,
      binding: { kind: 'host_machine' },
      path,
      named: await hostObjectToken(path),
    })
    if (read.kind !== 'done') throw new Error(`expected done, got ${JSON.stringify(read)}`)
    expect(read.value.bytes).toBeInstanceOf(Uint8Array)
    expect(new Uint8Array(read.value.bytes)).toEqual(new TextEncoder().encode('kept'))
    expect(await readFile(path, 'utf8')).toBe('kept')
    await first.dispose()
    await root.plugin(plugin, config)
    const fresh = providers[1]
    if (fresh === undefined) throw new Error('new provider was not registered')
    expect(fresh.generation).not.toBe(old.generation)
    expect(await fresh.inspectAcquisition(input)).toEqual({ kind: 'settled' })
    expect(await old.acquire(input)).toMatchObject({
      kind: 'rejected',
      reason: 'providerUnavailable',
    })
  } finally {
    await runtime.close()
    await root.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

describe('whether the host row offers the screen facility', () => {
  const backend = {
    name: 'fixture',
    verification: 'contract-suite' as const,
    permission: async () => 'satisfied' as const,
    list: async () => [],
    capture: async () => 'not-found' as const,
  }
  async function loaded(
    choose: () => Promise<
      { kind: 'offered'; backend: typeof backend } | { kind: 'absent'; reason: string }
    >,
    config: object = {},
  ) {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'app-host-screen-')))
    const runtime = createHostFilesRuntime({ diagnose: vi.fn() })
    const providers: EnvironmentProvider[] = []
    class Registry extends ExecutionEnvironmentRegistry<unknown> {
      protected override onRegisterProvider(provider: EnvironmentProvider) {
        providers.push(provider)
        return super.onRegisterProvider(provider)
      }
    }
    const root = new Context()
    await root.plugin(DynamisService)
    await root.plugin(Registry)
    const { plugin } = createExecutionHostBinding(runtime, {
      ...systemSources(process.pid),
      screen: choose,
    })
    const fiber = await root.plugin(plugin, { stateDirectory: directory, ...config })
    return {
      root,
      fiber,
      facilities: providers.at(-1)?.facilities,
      async close() {
        await runtime.close()
        await root.fiber.dispose()
        await rm(directory, { recursive: true, force: true })
      },
    }
  }

  it('offers it when the system has a backend: the provider lists it, and the application knows', async () => {
    const world = await loaded(async () => ({ kind: 'offered', backend }))
    try {
      expect(world.facilities).toEqual(['files', 'command', 'terminal', 'screen'])
      expect([...(hostOffers(world.root) ?? [])]).toEqual(world.facilities)
      await world.fiber.dispose()
      expect(hostOffers(world.root)).toBeUndefined()
      expect(hostSetAside(world.root)).toBeUndefined()
    } finally {
      await world.close()
    }
  })

  it('says to the other rows where it keeps what it sets aside, and by which limits', async () => {
    const overwritten = { retainedBytes: 9, keepMs: 7 }
    const world = await loaded(async () => ({ kind: 'offered', backend }), { overwritten })
    try {
      const stateDirectory = expect.any(String) as string
      expect(hostSetAside(world.root)).toEqual({ stateDirectory, ...overwritten })
    } finally {
      await world.close()
    }
  })

  it('offers none where the system has no backend', async () => {
    const world = await loaded(async () => ({ kind: 'absent', reason: 'no display' }))
    try {
      expect(world.facilities).toEqual(['files', 'command', 'terminal'])
      expect([...(hostOffers(world.root) ?? [])]).toEqual(world.facilities)
    } finally {
      await world.close()
    }
  })

  it('does not look for a backend when the operator turned the screen off', async () => {
    const choose = vi.fn(async () => ({ kind: 'offered' as const, backend }))
    const world = await loaded(choose, { screen: false })
    try {
      expect(choose).not.toHaveBeenCalled()
      expect(world.facilities).toEqual(['files', 'command', 'terminal'])
    } finally {
      await world.close()
    }
  })
})

describe('whether the host row offers the browser facility', () => {
  async function loaded(source: BrowserSource, config: object = {}) {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'app-host-browser-')))
    const runtime = createHostFilesRuntime({ diagnose: vi.fn() })
    const providers: EnvironmentProvider[] = []
    class Registry extends ExecutionEnvironmentRegistry<unknown> {
      protected override onRegisterProvider(provider: EnvironmentProvider) {
        providers.push(provider)
        return super.onRegisterProvider(provider)
      }
    }
    const root = new Context()
    await root.plugin(DynamisService)
    await root.plugin(Registry)
    const { plugin } = createExecutionHostBinding(runtime, {
      screen: async () => ({ kind: 'absent', reason: 'not looked at here' }),
      devices: [browserDeviceSource(source)],
    })
    const fiber = await root.plugin(plugin, { stateDirectory: directory, ...config })
    return {
      root,
      fiber,
      directory,
      facilities: providers.at(-1)?.facilities,
      async close() {
        await runtime.close()
        await root.fiber.dispose()
        await rm(directory, { recursive: true, force: true })
      },
    }
  }
  const executable = '/Applications/Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser'
  const fake = (): BrowserSource =>
    vi.fn(async () => ({
      backend: createFakeBrowserBackend().backend,
      prerequisites: async () => 'satisfied' as const,
    }))

  it('offers it where a host program is configured and the system has a backend for it', async () => {
    const source = fake()
    const world = await loaded(source, { browser: { executable, processes: 1 } })
    try {
      expect(world.facilities).toEqual(['files', 'command', 'terminal', 'browser'])
      expect([...(hostOffers(world.root) ?? [])]).toEqual(world.facilities)
      expect(source).toHaveBeenCalledWith(
        expect.objectContaining({ executable, stateDirectory: world.directory }),
      )
    } finally {
      await world.close()
    }
  })

  it('offers none and does not look for a backend where no host program is configured', async () => {
    const source = fake()
    const world = await loaded(source)
    try {
      expect(source).not.toHaveBeenCalled()
      expect(world.facilities).toEqual(['files', 'command', 'terminal'])
    } finally {
      await world.close()
    }
  })

  it('hands the configured tab limit and read maximum to the browser it offers', async () => {
    const world = await loaded(fake(), {
      browser: { executable, tabsPerTenant: 3, readCharsMax: 20_000 },
    })
    try {
      const offer = hostBrowserOffer(world.root)
      expect(offer === undefined || offer === 'none' ? undefined : offer.limit).toBe(3)
    } finally {
      await world.close()
    }
  })

  it('offers none where the system has no backend for the configured host', async () => {
    const world = await loaded(async () => undefined, { browser: { executable } })
    try {
      expect(world.facilities).toEqual(['files', 'command', 'terminal'])
      expect([...(hostOffers(world.root) ?? [])]).toEqual(world.facilities)
    } finally {
      await world.close()
    }
  })
})

const deviceNamed = (key: string): HostDevice => ({
  key: key as HostDevice['key'],
  descriptor: filesFacility as HostDevice['descriptor'],
  facility: () => ({}) as ReturnType<HostDevice['facility']>,
  release: async () => undefined,
  prerequisites: async () => 'satisfied',
})

it.each([
  [
    'a device that pictures the screens goes before the system, which is not even asked',
    1,
    true,
    0,
  ],
  ['no device pictures them: the system does', 0, true, 1],
  ['the operator wants no screens: nobody is asked for them', 1, false, 0],
  ['two devices picture them: nobody could tell which, so the row does not start', 2, true, 0],
] as const)('%s', async (_, picturing, wanted, asked) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'app-host-screens-')))
  const runtime = createHostFilesRuntime({ diagnose: vi.fn() })
  const root = new Context()
  const system = vi.fn(async () => ({ kind: 'absent', reason: 'not looked at here' }) as const)
  const screens = { of: () => ({}) as never, prerequisites: async () => 'satisfied' as const }
  const devices = Array.from({ length: picturing }, (_, at): HostDeviceSource => ({
    name: `eye${String(at)}`,
    parse: () => undefined,
    open: async () => ({ device: deviceNamed(`eye${String(at)}`), screens }),
  }))
  try {
    await root.plugin(DynamisService)
    await root.plugin(ExecutionEnvironmentRegistry)
    const { plugin } = createExecutionHostBinding(runtime, { screen: system, devices })
    const loaded = root.plugin(plugin, { stateDirectory: directory, screen: wanted })
    if (picturing === 2) await expect(loaded).rejects.toThrow('more than one device')
    else {
      await loaded
      expect(hostOffers(root)?.has('screen')).toBe(picturing === 1 && wanted)
    }
    expect(system).toHaveBeenCalledTimes(asked)
  } finally {
    await runtime.close()
    await root.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

it('offers a device it knows nothing of, with the settings under its name, and refuses what its source refuses', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'app-host-device-')))
  const runtime = createHostFilesRuntime({ diagnose: vi.fn() })
  const root = new Context()
  const open = vi.fn<HostDeviceSource['open']>(async () => ({ device: deviceNamed('lathe') }))
  const lathe: HostDeviceSource = {
    name: 'lathe',
    parse(value) {
      if (value !== 'fast') throw new ConfigError('invalid-config', 'no such speed')
      return { speed: value }
    },
    open,
  }
  try {
    await root.plugin(DynamisService)
    await root.plugin(ExecutionEnvironmentRegistry)
    const { plugin, parseConfig } = createExecutionHostBinding(runtime, {
      screen: async () => ({ kind: 'absent', reason: 'not looked at here' }),
      devices: [lathe],
    })
    await root.plugin(plugin, { stateDirectory: directory, lathe: 'fast' })
    expect(open.mock.calls[0]?.[1]).toEqual({
      settings: { speed: 'fast' },
      stateDirectory: directory,
    })
    expect([...(hostOffers(root) ?? [])]).toEqual(['files', 'command', 'terminal', 'lathe'])
    expect(() => parseConfig({ stateDirectory: directory, lathe: 'slow' })).toThrow('no such speed')
  } finally {
    await runtime.close()
    await root.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
