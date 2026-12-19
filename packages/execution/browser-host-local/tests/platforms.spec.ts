import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HOST_PROTOCOL } from '../src/host-protocol.ts'
import type { SeatProbe } from '../src/macos-seat.ts'
import {
  type BrowserSources,
  browserBackendFor,
  browserPrerequisites,
  diagnoseBrowser,
  serverRun,
} from '../src/platforms.ts'
import { seatMarkAt } from '../src/seat-mark.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A host bundle on disk, with only its executable: enough to be found, never started. */
function bundle(): { readonly executable: string; readonly stateDirectory: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'omne-browser-platform-')))
  dirs.push(root)
  const macos = join(root, 'Host.app', 'Contents', 'MacOS')
  mkdirSync(macos, { recursive: true })
  writeFileSync(join(macos, 'Host'), '')
  return { executable: join(macos, 'Host'), stateDirectory: join(root, 'state') }
}

const probe = (outOfDock: boolean | undefined, protocol: number | undefined): SeatProbe => ({
  frontPid: async () => 1,
  appType: async () => 'UIElement',
  pasteboardCount: async () => 0,
  outOfDock: async () => outOfDock,
  hostProtocol: async () => protocol,
})

function sources(
  host: BrowserSources['host'],
  out: boolean | 'unreadable' = true,
  protocol: number | 'none' = HOST_PROTOCOL,
) {
  const logged: string[] = []
  const given: BrowserSources = {
    host,
    run: 'run-1',
    clock: () => '2026-12-15T00:00:00.000Z',
    log: line => logged.push(line),
    probe: probe(
      out === 'unreadable' ? undefined : out,
      protocol === 'none' ? undefined : protocol,
    ),
  }
  return { given, logged }
}

describe('which system has a browser backend, and what it needs', () => {
  it('has one on macOS with a host that stays out of the Dock', async () => {
    const { given } = sources(bundle)
    expect(await browserBackendFor('darwin', given)).toBeDefined()
    expect(await browserPrerequisites('darwin', given)).toBe('satisfied')
  })

  it.each(['linux', 'win32'] as const)('has none on %s, and says so', async platform => {
    const { given, logged } = sources(bundle)
    expect(await browserBackendFor(platform, given)).toBeUndefined()
    expect(await browserPrerequisites(platform, given)).toBe('unsatisfied')
    expect(logged).toEqual([`browser: no browser backend for ${platform}`])
    expect(await diagnoseBrowser(platform, given)).toMatchObject({
      backend: null,
      problem: `no browser backend for ${platform}`,
    })
  })

  it('has none when no host program is configured', async () => {
    const { given } = sources(() => undefined)
    expect(await browserBackendFor('darwin', given)).toBeUndefined()
    expect((await diagnoseBrowser('darwin', given)).problem).toBe('no host program is configured')
    expect(await browserPrerequisites('darwin', given)).toBe('unsatisfied')
  })

  it('has none when the host program is not where it was configured', async () => {
    const { executable, stateDirectory } = bundle()
    const missing = executable.replace('Host.app', 'Gone.app')
    const { given } = sources(() => ({ executable: missing, stateDirectory }))
    expect(await browserBackendFor('darwin', given)).toBeUndefined()
    expect(await browserPrerequisites('darwin', given)).toBe('unsatisfied')
    expect((await diagnoseBrowser('darwin', given)).problem).toBe(
      `the host program is not at ${missing}`,
    )
  })

  it('never starts a host that would be in the Dock, and says so', async () => {
    const host = bundle()
    const { given } = sources(() => host, false)
    expect(await browserBackendFor('darwin', given)).toBeUndefined()
    expect(await browserPrerequisites('darwin', given)).toBe('unsatisfied')
    expect((await diagnoseBrowser('darwin', given)).problem).toBe(
      `${host.executable.replace(/\/Contents\/MacOS\/Host$/u, '')} is not marked to stay out of the Dock`,
    )
  })

  it.each([
    ['a newer', HOST_PROTOCOL + 1],
    ['an older', HOST_PROTOCOL - 1],
  ])(
    'has none when the host program speaks %s host protocol, and says both',
    async (_name, spoken) => {
      const host = bundle()
      const { given, logged } = sources(() => host, true, spoken)
      expect(await browserBackendFor('darwin', given)).toBeUndefined()
      expect(await browserPrerequisites('darwin', given)).toBe('unsatisfied')
      const said = `${host.executable.replace(/\/Contents\/MacOS\/Host$/u, '')} speaks host protocol ${String(spoken)}; this server speaks ${String(HOST_PROTOCOL)}`
      expect(logged).toEqual([`browser: ${said}`])
      expect((await diagnoseBrowser('darwin', given)).problem).toBe(said)
    },
  )

  it('has none when the host program declares no host protocol', async () => {
    const host = bundle()
    const { given } = sources(() => host, true, 'none')
    expect(await browserBackendFor('darwin', given)).toBeUndefined()
    expect(await browserPrerequisites('darwin', given)).toBe('unsatisfied')
    expect((await diagnoseBrowser('darwin', given)).problem).toMatch(
      new RegExp(`declares no host protocol; this server speaks ${String(HOST_PROTOCOL)}$`, 'u'),
    )
  })

  it('does not report satisfied when it cannot read whether the host stays out of the Dock', async () => {
    const { given } = sources(bundle, 'unreadable')
    expect(await browserBackendFor('darwin', given)).toBeUndefined()
    expect(await browserPrerequisites('darwin', given)).toBe('unknown')
  })

  it('diagnoses a touched seat of this run', async () => {
    const host = bundle()
    seatMarkAt(host.stateDirectory, 'run-1').write('window-shown', '2026-12-15T00:00:00.000Z')
    const { given } = sources(() => host)
    expect(await diagnoseBrowser('darwin', given)).toEqual({
      platform: 'darwin',
      backend: 'macos',
      executable: host.executable,
      problem: null,
      seatTouched: 'window-shown',
    })
  })

  it('does not start a browser once the seat was touched in this run, and says which way', async () => {
    const host = bundle()
    seatMarkAt(host.stateDirectory, 'run-1').write('became-active', '2026-12-15T00:00:00.000Z')
    const backend = await browserBackendFor('darwin', sources(() => host).given)
    const tripped: string[] = []
    const started = await backend!.start({
      tripped: which => tripped.push(which),
      signal: new AbortController().signal,
    })
    expect(started).toEqual({
      unavailable: 'the seat of this machine was touched during this run (became-active)',
      tripped: 'became-active',
    })
    expect(tripped).toEqual([])
  })
})

describe('one run of this server', () => {
  it('is the front door and the boot of the machine where the system tells the boot', async ({
    skip,
  }) => {
    skip(process.platform !== 'darwin', 'the boot is read the macOS way')
    const run = await serverRun('darwin', 4242)
    expect(run).toMatch(/^4242@\d{9,}$/u)
    expect(await serverRun('darwin', 4242)).toBe(run)
    expect(await serverRun('darwin', 4243)).not.toBe(run)
  })

  it('is the front door alone on a system with no backend', async () => {
    expect(await serverRun('freebsd', 4242)).toBe('4242')
  })
})
