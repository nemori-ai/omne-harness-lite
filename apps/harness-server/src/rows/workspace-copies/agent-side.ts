import type { AgentExecutionId } from '@omne-harness/agent-contract'
import { access, type Access, type TenantId } from '@omne-harness/legal-identity'
import {
  landingId,
  type CheckpointChange,
  type CheckpointId,
  type CopyDetail,
  type CopyStands,
  type FilesNamed,
  type InstanceId,
  type LandingId,
  type LandingTold,
  type LineOfWork,
  type OperationId,
  type Toward,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import type { CopiesAnswer, CopiesAsked } from '@omne-harness/workspace-tools'
import { byText, landingWordsOf, reasonText, stageText, whyText } from './words.ts'

const CHANGES_TOLD = 100
const LANDINGS_TOLD = 10
const LANDINGS_LOOKED_AT = 100
const STEPS_TOLD = 20
const SETTLES_WITHIN_MS = 20_000
const LOOKS_EVERY_MS = 250

/** What a step did, and how the copies were before it. */
export type StepSeen = Readonly<{
  step: string
  did: string
  copies: readonly Readonly<{ copy: string; checkpoint?: string; base?: string }>[]
}>

export type AgentSidePorts = Readonly<{
  copies(): WorkspaceCopies<unknown> | undefined
  /** The sessions of the works a session dispatched, whose changes are its to steer as well. */
  dispatchedBy(tenant: TenantId, session: string): Promise<readonly LineOfWork[] | 'unavailable'>
  stepsOf(
    at: Readonly<{ tenant: TenantId; session: string; execution: AgentExecutionId }>,
  ): Promise<readonly StepSeen[] | 'unavailable'>
  now(): number
  pause(ms: number, signal: AbortSignal): Promise<void>
}>

export type AgentAsking = Readonly<{
  principal: unknown
  tenant: TenantId
  session: string
  /** The round the call is made in; null: it is made by no step of one. */
  execution: AgentExecutionId | null
  operation: OperationId
  signal: AbortSignal
}>

const UNAVAILABLE: CopiesAnswer = { kind: 'unavailable' }
const done = (value: object): CopiesAnswer => ({ kind: 'done', value })
const refused = (
  reason: Extract<CopiesAnswer, { kind: 'refused' }>['reason'],
  detail?: string,
): CopiesAnswer => ({ kind: 'refused', reason, ...(detail !== undefined && { detail }) })

const filesOf = ({ count, first }: FilesNamed) =>
  count > first.length ? [...first, `and ${String(count - first.length)} more`] : [...first]
const changeText = (change: CheckpointChange): string =>
  change.kind === 'renamed'
    ? `renamed ${change.from} to ${change.path}`
    : `${change.kind} ${change.path}`
const changesOf = (changes: readonly CheckpointChange[]) => {
  const told = changes.slice(0, CHANGES_TOLD).map(changeText)
  const more = changes.length - told.length
  return more > 0 ? [...told, `and ${String(more)} more`] : told
}
const MIB = 1024 * 1024
const at = (ms: number) => new Date(ms).toISOString()

type Ready = Readonly<{
  copies: WorkspaceCopies<unknown>
  caller: Access<unknown>
  own: LineOfWork
  mine: ReadonlySet<LineOfWork>
}>

export function createAgentSide(ports: AgentSidePorts) {
  const whose = ({ own }: Ready, line: LineOfWork) =>
    line === own ? 'yours' : `dispatched by you, in session ${line}`

  function standsText({ copy, left, landed, putOff }: CopyStands): string {
    if (putOff !== null) return `put off: ${putOff}`
    const { state, why } = copy
    if (state.kind === 'closed') return `closed: ${whyText(why ?? { kind: 'discarded' })}`
    const isKept = why !== null && state.kind !== 'landing'
    if (isKept) return `${state.kind === 'rework' ? 'sent back' : 'not landed'}: ${whyText(why)}`
    if (state.kind !== 'open') return stageText(state.kind)
    if ('unread' in left) return `cannot be read: ${reasonText(left.unread)}`
    if (left.count > 0) return 'being worked in'
    return landed.files.count > 0 ? 'all of it landed' : 'nothing changed in it'
  }

  async function standsOf(ready: Ready): Promise<readonly CopyStands[] | null> {
    const all: CopyStands[] = []
    for (const line of ready.mine) {
      const stands = await ready.copies.stands(ready.caller, line)
      if (stands.kind === 'unavailable') return null
      if (stands.kind === 'read') all.push(...stands.copies)
    }
    return all
  }

  const isMine = ({ mine }: Ready, landing: LandingTold): boolean =>
    landing.kind === 'own' && landing.line !== null && mine.has(landing.line)

  const landingLine = (ready: Ready, landing: LandingTold) => ({
    landing: landing.landing,
    ...(landing.kind === 'own' && { name: landing.name, of: whose(ready, landing.line!) }),
    at: at(landing.atMs),
    files: filesOf(landing.files),
    ...(landing.isPartly && { only_a_part: true }),
    stands: landingWordsOf(landing.standing),
  })

  async function status(ready: Ready): Promise<CopiesAnswer> {
    const stands = await standsOf(ready)
    if (stands === null) return UNAVAILABLE
    const sources = new Map(stands.map(({ copy }) => [copy.source, copy.workspace]))
    const landings: LandingTold[] = []
    for (const [instance, workspace] of sources) {
      const listed = await ready.copies.landed.list(
        ready.caller,
        { workspace, instance },
        { before: null, limit: LANDINGS_LOOKED_AT },
      )
      if (listed.kind === 'unavailable') return UNAVAILABLE
      if (listed.kind === 'read')
        landings.push(...listed.landings.filter(each => isMine(ready, each)))
    }
    return done({
      copies: stands.map(each => ({
        copy: each.copy.copy,
        name: each.copy.name,
        of: whose(ready, each.copy.line),
        directory: each.copy.directory,
        source: each.sourceAt,
        stands: standsText(each),
        ...('count' in each.left && each.left.count > 0 ? { not_landed: filesOf(each.left) } : {}),
      })),
      landings: landings
        .toSorted((one, other) => other.atMs - one.atMs)
        .slice(0, LANDINGS_TOLD)
        .map(each => landingLine(ready, each)),
    })
  }

  async function copyOf(ready: Ready, copy: string) {
    const looked = await ready.copies.look(ready.caller, copy as InstanceId)
    if (looked.kind === 'unavailable') return UNAVAILABLE
    if (looked.kind === 'not-permitted' || !looked.copy.isOwn || !ready.mine.has(looked.copy.line))
      return refused('no-such-copy')
    return looked
  }

  /** Those that changed the copy. The latest is the one that asks, before which it was as it is now. */
  async function stepsFor(asking: AgentAsking, { copy }: CopyDetail) {
    const { tenant, session, execution } = asking
    if (execution === null) return []
    const steps = await ports.stepsOf({ tenant, session, execution })
    if (steps === 'unavailable') return steps
    const seen = steps.flatMap(({ step, did, copies }) => {
      const before = copies.find(each => each.copy === copy)
      return before?.checkpoint === undefined || before.base === undefined
        ? []
        : [{ step, did, checkpoint: before.checkpoint, base: before.base }]
    })
    return seen.filter(({ checkpoint }, index) => {
      const after = seen[index + 1]
      return after !== undefined && after.checkpoint !== checkpoint
    })
  }

  async function showCopy(ready: Ready, asking: AgentAsking, copy: string): Promise<CopiesAnswer> {
    const looked = await copyOf(ready, copy)
    if (looked.kind !== 'read') return looked
    const { copy: detail, changes, places, repositories } = looked
    const isOwn = detail.line === ready.own
    const steps = isOwn ? await stepsFor(asking, detail) : []
    return done({
      copy: detail.copy,
      name: detail.name,
      of: whose(ready, detail.line),
      directory: detail.directory,
      stands: detail.why === null ? stageText(detail.state.kind) : whyText(detail.why),
      not_landed:
        'unread' in changes ? `cannot be read: ${reasonText(changes.unread)}` : changesOf(changes),
      ...(repositories.count > 0 && { repositories_that_stay_here: filesOf(repositories) }),
      ...(places.length > 0 && {
        clashes: places.map(({ path, with: by, sides }) => ({
          path,
          with: byText(by),
          ...(sides !== null && {
            line: sides.own.line,
            yours: sides.own.lines.join('\n'),
            theirs: sides.theirs.lines.join('\n'),
          }),
        })),
      }),
      ...(steps === 'unavailable' ? { steps: 'cannot be read now' } : {}),
      ...(steps !== 'unavailable' &&
        steps.length > 0 && {
          steps: steps.slice(-STEPS_TOLD).map(({ step, did }) => ({ to: step, before: did })),
        }),
    })
  }

  async function landingOf(ready: Ready, text: string) {
    const landing = landingId(text)
    if (landing === null) return refused('no-such-landing')
    const told = await ready.copies.landed.told(ready.caller, landing)
    if (told.kind === 'unavailable') return UNAVAILABLE
    if (told.kind !== 'read') return refused('no-such-landing')
    return isMine(ready, told.value)
      ? { kind: 'mine' as const, landing }
      : refused('landing-of-others')
  }

  async function showLanding(ready: Ready, text: string): Promise<CopiesAnswer> {
    const found = await landingOf(ready, text)
    if (found.kind !== 'mine') return found
    const read = await ready.copies.landed.read(ready.caller, found.landing)
    if (read.kind !== 'read') return UNAVAILABLE
    const { landing, changes } = read.value
    return done({
      ...landingLine(ready, landing),
      ...(landing.kind === 'own' && { about: landing.about, checked: landing.checked }),
      changes: changes === null ? 'kept no more' : changesOf(changes),
    })
  }

  /** It is done by whoever does the landings, so it is waited for here, and not for ever. */
  async function settled(ready: Ready, landing: LandingId, signal: AbortSignal) {
    const untilMs = ports.now() + SETTLES_WITHIN_MS
    for (;;) {
      const told = await ready.copies.landed.told(ready.caller, landing)
      if (told.kind !== 'read') return null
      if (told.value.standing.kind !== 'going') return told.value
      if (signal.aborted || ports.now() >= untilMs) return told.value
      await ports.pause(LOOKS_EVERY_MS, signal)
    }
  }

  async function move(
    ready: Ready,
    { operation, signal }: AgentAsking,
    text: string,
    toward: Toward,
  ): Promise<CopiesAnswer> {
    const found = await landingOf(ready, text)
    if (found.kind !== 'mine') return found
    const { landing } = found
    const asked = { operation, landing, toward, by: ready.own }
    const moved = await ready.copies.landed.move(ready.caller, asked)
    switch (moved.kind) {
      case 'accepted':
      case 'no-change': {
        const now = await settled(ready, landing, signal)
        return now === null
          ? { kind: 'unknown' }
          : done({
              ...landingLine(ready, now),
              ...(moved.kind === 'no-change' && { was_so: true }),
            })
      }
      case 'going':
      case 'entangled':
      case 'kept-no-more':
      case 'conflict':
        return refused(moved.kind)
      case 'unknown':
      case 'not-permitted':
        return { kind: moved.kind }
      default:
        return UNAVAILABLE
    }
  }

  async function say(
    { copies, caller, own }: Ready,
    { execution }: AgentAsking,
    kind: 'put-off' | 'unchecked',
    reason: string,
  ): Promise<CopiesAnswer> {
    if (execution === null) return { kind: 'not-permitted' }
    const said = await copies.say(caller, own, { kind, run: execution, reason })
    if (said === 'no-copy') return refused('no-copy-here')
    if (said === 'unavailable') return { kind: 'unknown' }
    return done({
      noted:
        kind === 'put-off'
          ? 'Nothing of yours lands at the end of this round. It stays in your copy, and lands at the end of a later one.'
          : 'If the check cannot be run at the end of this round, what you changed lands without it, and the record says why.',
    })
  }

  async function goBack(
    ready: Ready,
    asking: AgentAsking,
    { copy, to }: Extract<CopiesAsked, { command: 'go_back' }>['params'],
  ): Promise<CopiesAnswer> {
    const looked = await copyOf(ready, copy)
    if (looked.kind !== 'read') return looked
    // Whoever works in it now would find other files under its hands.
    if (looked.copy.line !== ready.own) return refused('no-such-copy')
    const steps = to === 'last' ? [] : await stepsFor(asking, looked.copy)
    if (steps === 'unavailable') return UNAVAILABLE
    const step = steps.find(each => each.step === to)
    if (to !== 'last' && step === undefined) return refused('no-such-step')
    const back = await ready.copies.goBack(
      ready.caller,
      looked.copy.copy,
      step === undefined
        ? 'before-it-went-back'
        : { checkpoint: step.checkpoint as CheckpointId, base: step.base as CheckpointId },
    )
    switch (back.kind) {
      case 'gone-back':
        return done({
          went_back: 'The files are as they were then. Read a file again before you change it.',
          again: 'to: last puts them back as they were just now.',
        })
      case 'refused':
        return refused(back.reason)
      case 'not-permitted':
        return back
      case 'unavailable':
        return UNAVAILABLE
    }
  }

  async function discard(
    ready: Ready,
    { operation }: AgentAsking,
    copy: string,
  ): Promise<CopiesAnswer> {
    const looked = await copyOf(ready, copy)
    if (looked.kind !== 'read') return looked
    const closed = await ready.copies.discard(ready.caller, looked.copy.copy, operation)
    switch (closed.kind) {
      case 'closed': {
        const { state } = closed.copy
        const { inSource } = closed
        return done({
          discarded: looked.copy.name,
          ...(state.kind === 'closed' && { can_be_brought_back_until: at(state.keptUntilMs) }),
          ...(inSource !== null &&
            inSource.count > 0 && { stays_in_the_source: filesOf(inSource) }),
        })
      }
      case 'refused':
        return refused(closed.reason === 'partly-in-source' ? closed.reason : 'being-written')
      case 'not-permitted':
        return closed
      case 'unavailable':
        return UNAVAILABLE
    }
  }

  async function bringBack(
    ready: Ready,
    { operation }: AgentAsking,
    copy: string,
  ): Promise<CopiesAnswer> {
    const looked = await copyOf(ready, copy)
    if (looked.kind !== 'read') return looked
    const back = await ready.copies.bringBack(ready.caller, looked.copy.copy, operation)
    switch (back.kind) {
      case 'open':
      case 'no-change':
        return done({ open: looked.copy.name, directory: looked.copy.directory })
      case 'refused':
        return refused(back.reason)
      case 'too-many':
        return refused('too-many', String(back.most))
      case 'no-room':
        return refused('no-room', `${String(Math.ceil(back.missingBytes / MIB))} MiB`)
      case 'unavailable':
        return UNAVAILABLE
      case 'conflict':
        return refused('conflict')
      case 'not-permitted':
      case 'unknown':
        return { kind: back.kind }
    }
  }

  return async (asking: AgentAsking, asked: CopiesAsked): Promise<CopiesAnswer> => {
    const copies = ports.copies()
    const { principal, tenant, session } = asking
    const dispatched = await ports.dispatchedBy(tenant, session)
    if (copies === undefined || dispatched === 'unavailable') return UNAVAILABLE
    const own = session as LineOfWork
    const ready: Ready = {
      copies,
      caller: access(principal, tenant),
      own,
      mine: new Set([own, ...dispatched]),
    }
    switch (asked.command) {
      case 'status':
        return status(ready)
      case 'show':
        return asked.params.copy === undefined
          ? showLanding(ready, asked.params.landing!)
          : showCopy(ready, asking, asked.params.copy)
      case 'put_off':
        return say(ready, asking, 'put-off', asked.params.reason)
      case 'land_unchecked':
        return say(ready, asking, 'unchecked', asked.params.reason)
      case 'undo':
        return move(ready, asking, asked.params.landing, 'out')
      case 'redo':
        return move(ready, asking, asked.params.landing, 'in')
      case 'go_back':
        return goBack(ready, asking, asked.params)
      case 'discard':
        return discard(ready, asking, asked.params.copy)
      case 'bring_back':
        return bringBack(ready, asking, asked.params.copy)
    }
  }
}
export type AgentSide = ReturnType<typeof createAgentSide>
