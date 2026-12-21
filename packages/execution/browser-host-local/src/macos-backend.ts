import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserBackend, BrowserDriver, SeatTrip } from '@omne-harness/browser'
import { HostDriver } from './driver.ts'
import { HostProcess } from './host-process.ts'
import { HOST_LIMITS, HOST_PROTOCOL, type HostProxy } from './host-protocol.ts'
import type { SeatProbe } from './macos-seat.ts'
import type { SeatMark } from './seat-mark.ts'

export type BrowserProxyConfig = {
  readonly server: string
  readonly bypass?: string | undefined
  readonly username?: string | undefined
  readonly password?: string | undefined
}

export type BrowserHostConfig = {
  /** The executable inside the host's app bundle. */
  readonly executable: string
  readonly stateDirectory: string
  readonly proxy?: BrowserProxyConfig | undefined
}

const ALLOWED_PROXY_SCHEME = /^(?:https?|socks(?:4|5)?):$/u
const ALLOWED_RULE_PREFIX = /^(?:https?|socks(?:4|5)?|ftp)$/u
const HOST_PORT = /^(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+):\d{1,5}$/u
const CONTROL_CHAR = /[\r\n\0]/u

function parseProxyEndpoint(raw: string):
  | {
      readonly rules: string
      readonly username: string | null
      readonly password: string | null
    }
  | undefined {
  const hasScheme = raw.includes('://')
  if (!hasScheme && !HOST_PORT.test(raw)) return undefined
  const candidate = hasScheme ? raw : `http://${raw}`
  try {
    const parsed = new URL(candidate)
    if (!ALLOWED_PROXY_SCHEME.test(parsed.protocol) || !parsed.host) return undefined
    const username = parsed.username !== '' ? decodeURIComponent(parsed.username) : null
    const password =
      parsed.password !== '' ? decodeURIComponent(parsed.password) : username !== null ? '' : null
    return {
      rules: hasScheme ? `${parsed.protocol}//${parsed.host}` : parsed.host,
      username,
      password,
    }
  } catch {
    return undefined
  }
}

export function normalizeBrowserProxy(config: BrowserProxyConfig): HostProxy | undefined {
  const raw = config.server.trim()
  if (raw === '' || CONTROL_CHAR.test(raw)) return undefined
  let rules: string
  let urlUser: string | null = null
  let urlPass: string | null = null
  if (!raw.includes(';') && !raw.includes(',') && !raw.includes('=')) {
    const parsed = parseProxyEndpoint(raw)
    if (parsed === undefined) return undefined
    rules = parsed.rules
    urlUser = parsed.username
    urlPass = parsed.password
  } else {
    const segments = raw
      .split(/[;,]/u)
      .map(part => part.trim())
      .filter(Boolean)
    if (segments.length === 0) return undefined
    const normalized: string[] = []
    for (const seg of segments) {
      const eq = seg.indexOf('=')
      if (eq > 0) {
        const prefix = seg.slice(0, eq).trim().toLowerCase()
        const target = seg.slice(eq + 1).trim()
        if (!ALLOWED_RULE_PREFIX.test(prefix)) return undefined
        const parsed = parseProxyEndpoint(target)
        if (parsed === undefined || parsed.username !== null) return undefined
        normalized.push(`${prefix}=${parsed.rules}`)
      } else {
        const parsed = parseProxyEndpoint(seg)
        if (parsed === undefined || parsed.username !== null) return undefined
        normalized.push(parsed.rules)
      }
    }
    rules = normalized.join(';')
  }
  const bypass = config.bypass?.trim() ? config.bypass.trim() : null
  const username = config.username ?? urlUser
  const password = config.password ?? (username !== null ? (urlPass ?? '') : null)
  if (
    (bypass !== null && CONTROL_CHAR.test(bypass)) ||
    (username !== null && CONTROL_CHAR.test(username)) ||
    (password !== null && CONTROL_CHAR.test(password)) ||
    rules.length > HOST_LIMITS.proxyRules ||
    (bypass !== null && bypass.length > HOST_LIMITS.proxyBypass) ||
    (username !== null && username.length > HOST_LIMITS.proxyCredential) ||
    (password !== null && password.length > HOST_LIMITS.proxyCredential)
  )
    return undefined
  return { rules, bypass, username, password }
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

  async start(input: {
    readonly tripped: (which: SeatTrip) => void
    readonly signal: AbortSignal
  }): Promise<BrowserDriver | { readonly unavailable: string; readonly tripped?: SeatTrip }> {
    const { probe, mark, clock, log } = this.#parts
    const marked = mark.read()
    if (marked !== undefined)
      return {
        unavailable: `the seat of this machine was touched during this run (${marked})`,
        tripped: marked,
      }
    const problem = await hostProblem(this.#config.executable, probe)
    if (problem !== undefined) return { unavailable: problem.reason }
    const normalizedProxy =
      this.#config.proxy === undefined ? null : normalizeBrowserProxy(this.#config.proxy)
    if (this.#config.proxy !== undefined && normalizedProxy === undefined)
      return { unavailable: 'the configured browser proxy is invalid' }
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
        window: target => driver?.hidden(target),
        cookies: identity => driver?.cookiesChanged(identity),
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
    if (normalizedProxy !== null && normalizedProxy !== undefined) {
      const applied = await started.ask({ do: 'proxy', proxy: normalizedProxy })
      if (applied === undefined || typeof applied === 'string' || applied.to !== 'proxy') {
        await started.stop()
        return { unavailable: 'the browser failed to configure its proxy' }
      }
    }
    driver = await HostDriver.connect(started, async work => {
      const before = await probe.pasteboardCount()
      try {
        return await work()
      } finally {
        const after = await probe.pasteboardCount()
        if (before === undefined || after === undefined)
          log('browser: the pasteboard count could not be read')
        else if (before !== after) trip('pasteboard-changed', true)
      }
    })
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
