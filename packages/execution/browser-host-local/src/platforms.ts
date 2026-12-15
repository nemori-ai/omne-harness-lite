import type { BrowserBackend, SeatTrip } from '@omne-harness/browser'
import {
  type BackendParts,
  type BrowserHostConfig,
  type HostProblem,
  MacosBrowserBackend,
  hostProblem,
} from './macos-backend.ts'
import { type SeatProbe, macosBootInstant, macosSeatProbe } from './macos-seat.ts'
import { seatMarkAt } from './seat-mark.ts'

export type BrowserSources = {
  /** Where the host program and the state of this server are; undefined when none is configured. */
  readonly host: () => BrowserHostConfig | undefined
  /** This server run, as every worker of it names it. */
  readonly run: string
  readonly clock: () => string
  readonly log: (line: string) => void
  readonly probe?: SeatProbe
}

type Platform = {
  readonly probe: SeatProbe
  readonly boot: () => Promise<string | undefined>
  readonly backend: (config: BrowserHostConfig, parts: BackendParts) => BrowserBackend
}

/** One row for each system that has a backend; a system without a row has none. */
const PLATFORMS: Readonly<Partial<Record<NodeJS.Platform, Platform>>> = {
  darwin: {
    probe: macosSeatProbe,
    boot: macosBootInstant,
    backend: (config, parts) => new MacosBrowserBackend(config, parts),
  },
}

export async function serverRun(platform: NodeJS.Platform, front: number): Promise<string> {
  const boot = await PLATFORMS[platform]?.boot()
  return boot === undefined ? String(front) : `${String(front)}@${boot}`
}

export type BrowserPrerequisites = 'satisfied' | 'unsatisfied' | 'unknown'

export type BrowserDiagnosis = Readonly<{
  platform: string
  backend: 'macos' | null
  executable: string | null
  problem: string | null
  seatTouched: SeatTrip | null
}>

type Looked =
  | {
      readonly usable: false
      readonly row: Platform | undefined
      readonly config: BrowserHostConfig | undefined
      readonly problem: HostProblem
    }
  | {
      readonly usable: true
      readonly row: Platform
      readonly config: BrowserHostConfig
      readonly probe: SeatProbe
    }

async function look(platform: NodeJS.Platform, sources: BrowserSources): Promise<Looked> {
  const row = PLATFORMS[platform]
  const config = sources.host()
  if (row === undefined)
    return {
      usable: false,
      row,
      config,
      problem: { state: 'unsatisfied', reason: `no browser backend for ${platform}` },
    }
  if (config === undefined)
    return {
      usable: false,
      row,
      config,
      problem: { state: 'unsatisfied', reason: 'no host program is configured' },
    }
  const probe = sources.probe ?? row.probe
  const problem = await hostProblem(config.executable, probe)
  return problem === undefined
    ? { usable: true, row, config, probe }
    : { usable: false, row, config, problem }
}

/** The backend of this system, or undefined: no row, no host configured, or a host that cannot be used. */
export async function browserBackendFor(
  platform: NodeJS.Platform,
  sources: BrowserSources,
): Promise<BrowserBackend | undefined> {
  const found = await look(platform, sources)
  if (!found.usable) return undefined
  return found.row.backend(found.config, {
    probe: found.probe,
    mark: seatMarkAt(found.config.stateDirectory, sources.run),
    clock: sources.clock,
    log: sources.log,
  })
}

/** What the provider says of this facility's prerequisites; a missing piece is written to the log. */
export async function browserPrerequisites(
  platform: NodeJS.Platform,
  sources: BrowserSources,
): Promise<BrowserPrerequisites> {
  const found = await look(platform, sources)
  if (found.usable) return 'satisfied'
  sources.log(`browser: ${found.problem.reason}`)
  return found.problem.state
}

/** What one runs on a machine to see whether the browser works there, and if not what is missing. */
export async function diagnoseBrowser(
  platform: NodeJS.Platform,
  sources: BrowserSources,
): Promise<BrowserDiagnosis> {
  const found = await look(platform, sources)
  return {
    platform,
    backend: found.row === undefined ? null : 'macos',
    executable: found.config?.executable ?? null,
    problem: found.usable ? null : found.problem.reason,
    seatTouched:
      found.config === undefined
        ? null
        : (seatMarkAt(found.config.stateDirectory, sources.run).read() ?? null),
  }
}
