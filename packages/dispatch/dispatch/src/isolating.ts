import {
  landedEnd,
  mayHaveLanded,
  workEnd,
  type AttachedRoot,
  type CallContext,
  type Dispatch,
  type DispatchEvent,
  type GateRef,
  type Isolation,
  type IsolationRefusal,
  type LandingNow,
  type LeftOut,
  type WorkEnded,
  type WorkNow,
} from '@omne-harness/dispatch-contract'
import type { AttachedNow, ForeseenGate, IsolationPorts } from './copies-port.ts'

export type IsolationJudged =
  | Readonly<{ fact: 'none' }>
  /** `carried`: what the dispatching session may do now and the work will need. */
  | Readonly<{ fact: 'ready'; isolation: Isolation; carried: readonly GateRef[] }>
  | Readonly<{ fact: 'refused'; reason: IsolationRefusal; detail: string }>

const refused = (reason: IsolationRefusal, detail: string): IsolationJudged => ({
  fact: 'refused',
  reason,
  detail,
})
const NOT_HERE = refused('isolation-not-here', 'this deployment lays no copies')

type Lacking = Extract<AttachedNow, { lacks: string }>
const isLacking = (each: AttachedNow): each is Lacking => each.lacks !== null
const rootsOf = (all: readonly AttachedNow[]): readonly AttachedRoot[] =>
  all.flatMap(each => {
    if (each.lacks !== null) return []
    const { main: _main, lacks: _lacks, ...root } = each
    return [root]
  })

const USES: Readonly<Record<ForeseenGate['use'], string>> = {
  'change-copy': 'Changing files in the copy',
  'write-source': 'Taking changes into the source',
  'run-check': 'Running the check of the project',
  'run-prepare': 'Running what prepares the copy',
}
const gateText = ({ capability, key, target }: GateRef) =>
  `; its gate is ${capability} ${key}${target === undefined ? '' : ` for ${target}`}`
const saying = ({ use, about, gate }: ForeseenGate) =>
  `${USES[use]} (${about}${gate === null ? '' : gateText(gate)})`

function gatesRefusal(gates: readonly ForeseenGate[]): IsolationJudged | null {
  const barred = gates.find(({ use, stands }) => use === 'write-source' && stands === 'denied')
  if (barred !== undefined)
    return refused('source-not-writable', `${saying(barred)} is not allowed to this session`)
  const asks = gates.filter(({ stands }) => stands === 'asks')
  return asks.length === 0 ? null : refused('asks-a-person', asks.map(saying).join('; '))
}

const noteOf = (gate: ForeseenGate): readonly string[] => {
  if (gate.stands === 'denied') return [`${saying(gate)} is not allowed.`]
  if (gate.stands === 'partly')
    return [`${USES[gate.use]} is judged again for some paths: ${gate.about}.`]
  if (gate.stands === 'reviews')
    return [`${saying(gate)} is looked at there each time before it is done; it may be held back.`]
  return []
}

export async function copiesPossible(
  ports: IsolationPorts | null,
  ctx: CallContext,
  place: string,
): Promise<boolean | null> {
  if (ports === null) return false
  const attached = await ports.workspaces.at(ctx.tenant, ctx.session, place)
  return attached.kind === 'read' ? rootsOf(attached.value).some(({ writable }) => writable) : null
}

/** Whether copies can be laid for the work, and of what. Null: it cannot be told now. */
export async function isolationJudged(
  ports: IsolationPorts | null,
  ctx: CallContext,
  place: string,
): Promise<IsolationJudged | null> {
  if (ports === null) return NOT_HERE
  const attached = await ports.workspaces.at(ctx.tenant, ctx.session, place)
  if (attached.kind !== 'read') return null
  const all = attached.value
  const lacking = all.filter(isLacking)
  const main = lacking.find(each => each.main)
  if (main !== undefined)
    return refused('main-place-unusable', `${main.name} cannot be used now: ${main.lacks}`)
  const without = lacking.filter(({ writable }) => writable)
  const roots = rootsOf(all)
  if (!roots.some(({ writable }) => writable)) {
    const why = without.map(({ name, lacks }) => `${name} cannot be used now: ${lacks}`)
    const nothing = 'this session has no workspace it may write'
    return refused('nothing-to-copy', [nothing, ...why].join('; '))
  }
  const gates = await ports.permissions.foresee(ctx, roots)
  if (gates.kind !== 'read') return null
  const refusal = gatesRefusal(gates.value)
  if (refusal !== null) return refusal
  const isolation: Isolation = {
    roots,
    without: without.map(({ at, name, lacks }): LeftOut => ({ at, name, reason: lacks })),
    notes: gates.value.flatMap(noteOf),
    copies: { kind: 'unlaid' },
    kept: null,
  }
  const carried = gates.value.flatMap(({ gate, stands }) =>
    stands === 'allowed' && gate !== null ? [gate] : [],
  )
  return { fact: 'ready', isolation, carried }
}

const NOT_LAID = { kind: 'session-failed', cause: 'copies-not-laid' } as const
/** Longer than laying takes, and than what is in its way for a while stays there. */
const LAY_WITHIN_MS = 10 * 60_000

/** Every copy, and then the place that has them. Null: not known yet, so the same is asked again, but not for ever. */
export async function laidFor(
  ports: IsolationPorts | null,
  dispatch: Dispatch,
  now: string,
): Promise<DispatchEvent | null> {
  const laid = await laidOnce(ports, dispatch)
  if (laid !== null || Date.parse(now) - Date.parse(dispatch.acceptedAt) < LAY_WITHIN_MS)
    return laid
  return {
    ...NOT_LAID,
    detail: 'it was tried for ten minutes, and each time something was in the way',
  }
}

async function laidOnce(
  ports: IsolationPorts | null,
  { id, tenant, session, dispatcher, name, place, isolation }: Dispatch,
): Promise<DispatchEvent | null> {
  if (ports === null || isolation === null || name === null || place === null) return null
  const { roots, without } = isolation
  const laid = await ports.copies.lay(tenant, {
    operation: id,
    line: session,
    dispatcher,
    name,
    roots,
  })
  if (laid.kind === 'refused') return { ...NOT_LAID, detail: laid.reason }
  if (laid.kind !== 'laid') return null
  const missing = roots.filter(({ at, writable }) => writable && !laid.roots.some(r => r.at === at))
  if (missing.length > 0)
    return { ...NOT_LAID, detail: `no copy of ${missing.map(root => root.name).join(', ')}` }
  const placed = await ports.workspaces.forNew(tenant, {
    operation: id,
    line: session,
    dispatcher,
    place,
    laid: laid.roots,
    without: without.map(({ at }) => at),
  })
  if (placed.kind === 'refused') return { ...NOT_LAID, detail: placed.reason }
  if (placed.kind !== 'placed') return null
  return { kind: 'copies-laid', roots: laid.roots, place: placed.place }
}

/** What became of the changes of its work, in every copy of it. Null: it cannot be told now. */
export async function landingOf(
  ports: IsolationPorts | null,
  { tenant, session }: Dispatch,
): Promise<LandingNow | null> {
  const read = await ports?.copies.landing(tenant, session)
  return read?.kind === 'read' ? read.value : null
}

/** What ends the work, the changes counted in when it has copies. Null: it goes on, or that cannot be told now. */
export async function endOf(
  ports: IsolationPorts | null,
  dispatch: Dispatch,
  work: WorkNow,
): Promise<WorkEnded | null> {
  if (dispatch.isolation === null) return workEnd(work)
  if (!mayHaveLanded(work, dispatch.isolation)) return null
  const landing = await landingOf(ports, dispatch)
  return landing === null ? null : landedEnd(work, landing)
}
