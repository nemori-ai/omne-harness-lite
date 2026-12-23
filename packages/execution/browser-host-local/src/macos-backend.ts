import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BrowserBackend, BrowserDriver, SeatTrip } from '@omne-harness/browser'
import { HostDriver } from './driver.ts'
import { FileRoom } from './file-room.ts'
import { HostProcess } from './host-process.ts'
import { HOST_PROTOCOL, type HostProxy } from './host-protocol.ts'
import type { SeatProbe } from './macos-seat.ts'
import { normalizeBrowserProxy, type BrowserProxyConfig } from './proxy.ts'
import type { SeatMark } from './seat-mark.ts'

export type { BrowserProxyConfig }

export type BrowserHostConfig = {
  /** The executable inside the host's app bundle. */
  readonly executable: string
  readonly stateDirectory: string
  /** Where what a person downloads is saved; the downloads of whoever runs the server unless given. */
  readonly downloads?: string | undefined
  readonly proxy?: BrowserProxyConfig | undefined
}

export type BackendParts = {
  readonly probe: SeatProbe
  readonly mark: SeatMark
  readonly clock: () => string
  readonly log: (line: string) => void
}

export const bundleOf = (executable: string): string | undefined =>
  /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/u.exec(executable)?.[1]

export type HostProblem = { readonly state: 'unsatisfied' | 'unknown'; readonly reason: string }

/** Why this host cannot be used at all; undefined when it can be started. */
export async function hostProblem(
  executable: string,
  probe: SeatProbe,
): Promise<HostProblem | undefined> {
  const bundle = bundleOf(executable)
  if (bundle === undefined || !existsSync(executable))
    return { state: 'unsatisfied', reason: `the host program is not at ${executable}` }
  const out = await probe.outOfDock(bundle)
  if (out === undefined)
    return { state: 'unknown', reason: `whether ${bundle} stays out of the Dock could not be read` }
  if (!out)
    return { state: 'unsatisfied', reason: `${bundle} is not marked to stay out of the Dock` }
  const protocol = await probe.hostProtocol(bundle)
  if (protocol === HOST_PROTOCOL) return undefined
  const spoken =
    protocol === undefined
      ? 'declares no host protocol'
      : `speaks host protocol ${String(protocol)}`
  return {
    state: 'unsatisfied',
    reason: `${bundle} ${spoken}; this server speaks ${String(HOST_PROTOCOL)}`,
  }
}

/** One browser process at a time, run so that the person's seat is never part of it. */
export class MacosBrowserBackend implements BrowserBackend {
  readonly #config: BrowserHostConfig
  readonly #parts: BackendParts

  constructor(config: BrowserHostConfig, parts: BackendParts) {
    this.#config = config
    this.#parts = parts
  }

  async #applyProxy(started: HostProcess, proxy: HostProxy | null): Promise<string | undefined> {
    if (proxy === null) return undefined
    const applied = await started.ask({ do: 'proxy', proxy })
    if (applied !== undefined && typeof applied !== 'string' && applied.to === 'proxy')
      return undefined
    await started.stop()
    return 'the browser failed to configure its proxy'
  }

  async #preflight(): Promise<
    | { readonly proxy: HostProxy | null }
    | { readonly unavailable: string; readonly tripped?: SeatTrip }
  > {
    const { probe, mark } = this.#parts
    const marked = mark.read()
    if (marked !== undefined)
      return {
        unavailable: `the seat of this machine was touched during this run (${marked})`,
        tripped: marked,
      }
    const problem = await hostProblem(this.#config.executable, probe)
    if (problem !== undefined) return { unavailable: problem.reason }
    if (this.#config.proxy === undefined) return { proxy: null }
    const proxy = normalizeBrowserProxy(this.#config.proxy)
    return proxy === undefined
      ? { unavailable: 'the configured browser proxy is invalid' }
      : { proxy }
  }

  async start(input: {
    readonly tripped: (which: SeatTrip) => void
    readonly signal: AbortSignal
  }): Promise<BrowserDriver | { readonly unavailable: string; readonly tripped?: SeatTrip }> {
    const checked = await this.#preflight()
    if ('unavailable' in checked) return checked
    const { probe, mark, clock, log } = this.#parts
    const hosts = join(this.#config.stateDirectory, 'browser-hosts')
    mkdirSync(hosts, { recursive: true })
    let driver: HostDriver | undefined
    let host: HostProcess | undefined
    let ending = false
    const trip = (which: SeatTrip, write: boolean) => {
      if (ending) return
      ending = true
      if (write) mark.write(which, clock())
      log(`browser: the seat was touched (${which}); this browser process stops`)
      input.tripped(which)
      void (driver === undefined ? host?.stop() : driver.stop())
    }
    const started = await HostProcess.start(
      this.#config.executable,
      hosts,
      {
        trip: which => trip(which, true),
        page: (target, happened) => driver?.heard(target, happened),
        live: (target, news) => driver?.told(target, news),
        picture: (target, picture) => driver?.told(target, { kind: 'picture', picture }),
        opened: (target, by) => driver?.opened(target, by),
        cookies: identity => driver?.cookiesChanged(identity),
        storage: identity => driver?.storageChanged(identity),
        log: line => log(`browser host: ${line}`),
      },
      input.signal,
    )
    if ('unavailable' in started) return started
    host = started
    const failed = await selfCheck(started, probe)
    if (failed !== undefined) {
      trip('self-check-failed', true)
      await started.stop()
      return {
        unavailable: `the browser failed its seat check: ${failed}`,
        tripped: 'self-check-failed',
      }
    }
    const proxyError = await this.#applyProxy(started, checked.proxy)
    if (proxyError !== undefined) return { unavailable: proxyError }
    const downloads = this.#config.downloads ?? join(homedir(), 'Downloads')
    driver = new HostDriver(started, new FileRoom(join(started.data, 'picked'), downloads))
    const unwatch = mark.watch(which => trip(which, false))
    void started.ended.then(unwatch)
    return driver
  }
}

async function selfCheck(host: HostProcess, probe: SeatProbe): Promise<string | undefined> {
  const pid = host.child.pid
  if (pid === undefined) return 'the host has no process id'
  if ((await probe.appType(pid)) === 'Foreground')
    return 'the host is registered as a foreground app'
  if ((await probe.frontPid()) === pid) return 'the host has the keyboard'
  const seat = await host.ask({ do: 'seat' })
  if (seat === undefined || typeof seat === 'string' || seat.to !== 'seat')
    return 'the host did not answer its seat'
  if (seat.visible !== 0) return `the host shows ${String(seat.visible)} windows`
  return undefined
}
