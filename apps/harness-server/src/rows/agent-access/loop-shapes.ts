import type { LoopRegionStanding, LoopShareStanding, LoopStood } from '@omne-harness/agent-contract'
import type { LoopStandingFrame, SessionLoopRead } from '@omne-harness/agent-access'
import {
  readJsonText,
  writeJsonText,
  type JsonLimits,
  type JsonValue,
} from '@omne-harness/json-text'

const LIMITS: JsonLimits = {
  maxBytes: 4_000_000,
  maxDepth: 64,
  maxItems: 100_000,
  maxMembers: 10_000,
  maxStringLength: 1_000_000,
  maxNumberLength: 100,
}

export function jsonOf(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new Error('agent-access: a value is not JSON within the limits')
  return read.value
}

export type LoopBody = Extract<SessionLoopRead, { kind: 'read' }>['loop']
type Idle = Extract<LoopBody, { kind: 'idle' }>
type LoopStandingBody = LoopStandingFrame['standing']
export type LoopFinalStandingBody = NonNullable<Idle['last']>['standing']
type LoopPinBody = Idle['next']['pin']
type Region = LoopStandingBody['regions'][number]
type Pin = Readonly<{ name: string; version: string }> | Readonly<{ digest: string }>

const shareOf = (share: LoopShareStanding) =>
  typeof share === 'string' ? share : share.withdrawn ? 'withdrawing' : 'open'

// The tree laid flat: a region, then the regions of its open shares, each under the path of share indexes that leads to it.
function regionsOf(region: LoopRegionStanding, path: readonly number[]): Region[] {
  const { node, call, walked, shares } = region
  const own: Region = {
    path: [...path],
    node,
    ...(call === null ? {} : { call }),
    walked: walked.map(({ max, ...route }) => (max === null ? route : { ...route, max })),
    ...(shares === null ? {} : { shares: shares.map(shareOf) }),
  }
  const open = (shares ?? []).flatMap((share, index) =>
    typeof share === 'string' ? [] : regionsOf(share, [...path, index]),
  )
  return [own, ...open]
}

export function standingBody({ root, detached, exits }: Omit<LoopStood, 'revision'>) {
  const [top, ...rest] = regionsOf(root, [])
  return {
    regions: [top!, ...rest],
    detached: [...detached],
    exits: [...exits],
  } satisfies LoopStandingBody
}

const REVISION = /^(0|[1-9][0-9]*)$/u

/** The frame of a standing; none when its revision is not a whole number, which no subscriber could order. */
export function standingFrame(execution: string, stood: LoopStood): LoopStandingFrame | null {
  if (!REVISION.test(stood.revision)) return null
  return { kind: 'standing', execution, revision: stood.revision, standing: standingBody(stood) }
}

export function pinBody(pin: Pin): LoopPinBody {
  return 'digest' in pin
    ? { kind: 'graph', digest: pin.digest }
    : { kind: 'named', name: pin.name, version: pin.version }
}

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0
const isName = (value: unknown): value is string => typeof value === 'string' && value !== ''
type Checks<K extends string> = Readonly<Record<K, (value: unknown) => boolean>>

// The rows of one count of a final standing, each with exactly the checked members; null when a row fails a check.
function rowsOf<K extends string>(value: unknown, checks: Checks<K>): Record<K, never>[] | null {
  if (!Array.isArray(value)) return null
  const keys = Object.keys(checks) as K[]
  const rows = value.map((row: unknown) => {
    const members = (typeof row === 'object' && row !== null ? row : {}) as Record<K, never>
    if (!keys.every(key => checks[key](members[key]))) return null
    return Object.fromEntries(keys.map(key => [key, members[key]])) as Record<K, never>
  })
  return rows.every(row => row !== null) ? rows : null
}

/** The standing an execution ended on, as Session kept it, in the shape of the protocol; null when it is not that shape. */
export function finalStandingBody(kept: unknown): LoopFinalStandingBody | null {
  if (typeof kept !== 'object' || kept === null) return null
  const { exits, shares, stopped } = kept as Record<string, unknown>
  const left = rowsOf(exits, { node: isName, exit: isName, to: isName, times: isCount })
  const ended = rowsOf(shares, {
    node: isName,
    returned: isCount,
    raised: isCount,
    withdrawn: isCount,
  })
  const held = rowsOf(stopped, { node: isName, times: isCount })
  if (left === null || ended === null || held === null) return null
  return { exits: left, shares: ended, stopped: held }
}

// The standing a run ended on, off one history entry: on its terminal entry, or noted on the history once a cancelled run settled.
function keptStanding(kind: string, payload: unknown, run: string): unknown {
  const entry = (typeof payload === 'object' && payload !== null ? payload : {}) as {
    run?: unknown
    standing?: unknown
    terminal?: { run?: unknown }
    end?: { standing?: unknown }
  }
  if (kind === 'run.terminal') return entry.terminal?.run === run ? entry.end?.standing : undefined
  return kind === 'history.annotated' && entry.run === run ? entry.standing : undefined
}

type Kept = Readonly<{ kind: string; payload: JsonValue }>

/** The standing a run ended on, off a page of the history of its session; null when the page holds none. */
export function standingKept(entries: readonly Kept[], run: string): unknown {
  for (const { kind, payload } of entries) {
    const standing = keptStanding(kind, JSON.parse(writeJsonText(payload)), run)
    if (standing !== undefined) return standing
  }
  return null
}
