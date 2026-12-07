import type { LoopRegionStanding, LoopShareStanding, LoopStood } from '@omne-harness/agent-contract'
import type { LoopStandingFrame, SessionLoopRead } from '@omne-harness/agent-access'
import { readJsonText, type JsonLimits, type JsonValue } from '@omne-harness/json-text'

const LIMITS: JsonLimits = {
  maxBytes: 4_000_000,
  maxDepth: 64,
  maxItems: 100_000,
  maxMembers: 10_000,
  maxStringLength: 1_000_000,
  maxNumberLength: 100,
}

/** A value of the domain as the JSON value the protocol carries. */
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

export function standingBody({ root, detached }: Pick<LoopStood, 'root' | 'detached'>) {
  const [top, ...rest] = regionsOf(root, [])
  return { regions: [top!, ...rest], detached: [...detached] } satisfies LoopStandingBody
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
const rowsOf = (value: unknown): Record<string, unknown>[] | null =>
  Array.isArray(value) && value.every(item => typeof item === 'object' && item !== null)
    ? (value as Record<string, unknown>[])
    : null

/** The standing an execution ended on, as Session kept it, in the shape of the protocol; null when it is not that shape. */
export function finalStandingBody(kept: unknown): LoopFinalStandingBody | null {
  if (typeof kept !== 'object' || kept === null) return null
  const { exits, shares, stopped } = kept as Record<string, unknown>
  const [left, ended, held] = [rowsOf(exits), rowsOf(shares), rowsOf(stopped)]
  if (left === null || ended === null || held === null) return null
  const body: LoopFinalStandingBody = { exits: [], shares: [], stopped: [] }
  const out = body as {
    -readonly [K in keyof LoopFinalStandingBody]: LoopFinalStandingBody[K][number][]
  }
  for (const { node, exit, times } of left) {
    if (!isName(node) || !isName(exit) || !isCount(times)) return null
    out.exits.push({ node, exit, times })
  }
  for (const { node, returned, raised, withdrawn } of ended) {
    if (!isName(node) || !isCount(returned) || !isCount(raised) || !isCount(withdrawn)) return null
    out.shares.push({ node, returned, raised, withdrawn })
  }
  for (const { node, times } of held) {
    if (!isName(node) || !isCount(times)) return null
    out.stopped.push({ node, times })
  }
  return body
}

/** The standing a run ended on, off one history entry: on its terminal entry, or noted on the history once a cancelled run settled. */
export function keptStanding(kind: string, payload: unknown, run: string): unknown {
  const entry = (typeof payload === 'object' && payload !== null ? payload : {}) as {
    run?: unknown
    standing?: unknown
    terminal?: { run?: unknown }
    end?: { standing?: unknown }
  }
  if (kind === 'run.terminal') return entry.terminal?.run === run ? entry.end?.standing : undefined
  return kind === 'history.annotated' && entry.run === run ? entry.standing : undefined
}
