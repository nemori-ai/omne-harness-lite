import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeBrowserBackend } from '@omne-harness/browser/testing'
import type { BrowserSources } from '@omne-harness/browser-host-local'
import { systemBrowser } from '../../../src/rows/browser/browser.ts'

const ports = vi.hoisted(() => ({
  backendFor: vi.fn(),
  prerequisites: vi.fn(),
  serverRun: vi.fn(),
}))

vi.mock('@omne-harness/browser-host-local', async importOriginal => {
  const actual = await importOriginal<typeof import('@omne-harness/browser-host-local')>()
  return {
    ...actual,
    browserBackendFor: ports.backendFor,
    browserPrerequisites: ports.prerequisites,
    serverRun: ports.serverRun,
  }
})

describe('the system browser source of the host row', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('hands the host program, proxy, clock, log and run to the backend lookup', async () => {
    const backend = createFakeBrowserBackend().backend
    ports.serverRun.mockResolvedValue('run-7')
    ports.backendFor.mockResolvedValue(backend)
    ports.prerequisites.mockResolvedValue('satisfied')
    const clock = () => '2026-12-18T00:00:00.000Z'
    const log = vi.fn()
    const proxy = { server: 'proxy.example.com:8080' }
    const source = systemBrowser(4242, 'darwin')
    const parts = await source({
      executable: '/Applications/Browser.app/Contents/MacOS/Browser',
      stateDirectory: '/state',
      proxy,
      clock,
      log,
    })
    expect(ports.serverRun).toHaveBeenCalledWith('darwin', 4242)
    expect(ports.backendFor).toHaveBeenCalledTimes(1)
    const [platform, sources] = ports.backendFor.mock.calls[0] as unknown as [
      string,
      BrowserSources,
    ]
    expect(platform).toBe('darwin')
    expect(sources.run).toBe('run-7')
    expect(sources.clock).toBe(clock)
    expect(sources.log).toBe(log)
    expect(sources.host()).toEqual({
      executable: '/Applications/Browser.app/Contents/MacOS/Browser',
      stateDirectory: '/state',
      proxy,
    })
    expect(parts).toEqual({ backend, prerequisites: expect.any(Function) })
    await expect(parts?.prerequisites()).resolves.toBe('satisfied')
    expect(ports.prerequisites).toHaveBeenCalledWith('darwin', sources)
  })

  it('leaves the proxy out of the host config when none is configured', async () => {
    const backend = createFakeBrowserBackend().backend
    ports.serverRun.mockResolvedValue('run-8')
    ports.backendFor.mockResolvedValue(backend)
    ports.prerequisites.mockResolvedValue('satisfied')
    const source = systemBrowser(8, 'linux')
    await source({
      executable: '/x',
      stateDirectory: '/s',
      clock: () => '2026-12-18T00:00:00.000Z',
      log: () => undefined,
    })
    const [, sources] = ports.backendFor.mock.calls[0] as unknown as [string, BrowserSources]
    const host = sources.host()
    expect(host).toEqual({ executable: '/x', stateDirectory: '/s' })
    expect(host !== undefined && 'proxy' in host).toBe(false)
  })

  it('asks the prerequisites and offers none when the system has no backend', async () => {
    ports.serverRun.mockResolvedValue('run-9')
    ports.backendFor.mockResolvedValue(undefined)
    ports.prerequisites.mockResolvedValue('unsatisfied')
    const source = systemBrowser(9, 'linux')
    const parts = await source({
      executable: '/x',
      stateDirectory: '/s',
      clock: () => '2026-12-18T00:00:00.000Z',
      log: () => undefined,
    })
    expect(parts).toBeUndefined()
    expect(ports.prerequisites).toHaveBeenCalledTimes(1)
    expect(ports.prerequisites.mock.calls[0]?.[0]).toBe('linux')
  })
})
