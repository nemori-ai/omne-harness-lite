import type { LoopData } from '@omne-harness/agent-contract'
import { access, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { ABORTED, unlessAborted } from '@omne-harness/time-source'
import type {
  InstanceId,
  LineOfWork,
  StepStood,
  TakenEarly,
  WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import { notTakenText } from './words.ts'

const OUT_OF_TIME = 'it took longer than a step waits'
const SESSIONS_REMEMBERED = 1_000
const CLASHES_TOLD = 10

export type SteppingAt = Readonly<{
  principal: unknown
  tenant: TenantId
  session: SessionId
  line: LineOfWork
}>
export type StepSidePorts = Readonly<{
  copies(): Pick<WorkspaceCopies<unknown>, 'among' | 'stand' | 'takeIn'> | undefined
  /** The instances the session has attached now; null while that cannot be told. */
  attached(at: SteppingAt): Promise<readonly InstanceId[] | null>
  /** Puts it into the session, once for each `request`. */
  tell(at: SteppingAt, request: string, text: string, signal: AbortSignal): Promise<boolean>
  warn(line: string): void
}>

export type BeforeStep = Readonly<{ isMore: boolean; before?: LoopData }>
type Doing = {
  readonly stood: Map<InstanceId, StepStood>
  isTold: boolean
}

/** Each is told of one step alone: the one it was before. */
function takenFrom({ stood }: Doing, copy: InstanceId): StepStood | undefined {
  const each = stood.get(copy)
  stood.delete(copy)
  return each
}

const NOTHING: BeforeStep = { isMore: false }
type Clash = Extract<TakenEarly, { kind: 'took' }>['notTaken'][number]

/** How the copies of a session are before each of its steps, and what of the source comes into them then. What does not come in time is there for the next step. */
export function createStepSide(ports: StepSidePorts) {
  const running = new Map<SessionId, Readonly<{ doing: Doing; end: Promise<void> }>>()
  const told = new Map<SessionId, Set<string>>()

  function isNews(session: SessionId, { id }: Clash): boolean {
    const known = told.get(session) ?? new Set<string>()
    told.delete(session)
    told.set(session, known)
    const [oldest] = told.keys()
    if (told.size > SESSIONS_REMEMBERED) told.delete(oldest!)
    return !known.has(id)
  }

  async function tellClashes(
    at: SteppingAt,
    clashes: readonly Clash[],
    signal: AbortSignal,
  ): Promise<boolean> {
    let isTold = false
    for (const clash of clashes.filter(each => isNews(at.session, each)).slice(0, CLASHES_TOLD)) {
      if (!(await ports.tell(at, `not-taken/${clash.id}`, notTakenText(clash), signal))) continue
      told.get(at.session)?.add(clash.id)
      isTold = true
    }
    return isTold
  }

  async function work(
    at: SteppingAt,
    copies: NonNullable<ReturnType<StepSidePorts['copies']>>,
    all: readonly InstanceId[],
    doing: Doing,
    within: AbortSignal,
  ): Promise<void> {
    const as = access(at.principal, at.tenant)
    for (const copy of all) doing.stood.set(copy, await copies.stand(as, copy))
    for (const copy of all) {
      if (within.aborted) return
      const took = await copies.takeIn(as, at.line, copy, within)
      if (took.kind === 'unavailable') ports.warn(`${copy} took nothing in: ${took.diagnostic}`)
      if (took.kind === 'took' && (await tellClashes(at, took.notTaken, within)))
        doing.isTold = true
    }
  }

  function start(...asked: Parameters<typeof work>): Promise<void> {
    const [{ session }, , , doing] = asked
    const end = work(...asked)
      .catch((error: unknown) => ports.warn(`before a step of ${session}: ${String(error)}`))
      .finally(() => {
        if (running.get(session)?.end === end) running.delete(session)
      })
    running.set(session, { doing, end })
    return end
  }

  const noted = (stood: readonly StepStood[], isMore: boolean): BeforeStep =>
    stood.length === 0
      ? { isMore }
      : { isMore, before: { copies: stood.map(each => ({ ...each })) } }

  return {
    /** Whoever lands the work of a session waits for what still comes into its copies. */
    settled: async (session: SessionId, signal: AbortSignal): Promise<void> => {
      const under = running.get(session)
      if (under !== undefined) await unlessAborted(under.end, signal)
    },

    async before(at: SteppingAt, within: AbortSignal): Promise<BeforeStep> {
      const copies = ports.copies()
      const attached = copies === undefined ? null : await ports.attached(at)
      if (copies === undefined || attached === null || attached.length === 0) return NOTHING
      const all = await copies.among(access(at.principal, at.tenant), attached)
      if (all === 'unavailable' || all.length === 0) return NOTHING

      const missing = (copy: InstanceId): StepStood => ({ copy, missing: OUT_OF_TIME })
      const under = running.get(at.session)
      if (under !== undefined && (await unlessAborted(under.end, within)) === ABORTED)
        return noted(
          all.map(copy => takenFrom(under.doing, copy) ?? missing(copy)),
          false,
        )
      const doing: Doing = { stood: new Map(), isTold: false }
      await unlessAborted(start(at, copies, all, doing, within), within)
      const stood = all.map(
        copy => takenFrom(doing, copy) ?? (under && takenFrom(under.doing, copy)),
      )
      return noted(
        stood.map((each, index) => each ?? missing(all[index]!)),
        doing.isTold || under?.doing.isTold === true,
      )
    },
  }
}
export type StepSide = ReturnType<typeof createStepSide>
