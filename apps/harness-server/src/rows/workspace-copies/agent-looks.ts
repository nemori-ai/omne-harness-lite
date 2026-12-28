import type { AgentExecutionId } from '@omne-harness/agent-contract'
import type { Access, TenantId } from '@omne-harness/legal-identity'
import {
  landingId,
  type CheckpointChange,
  type CopyDetail,
  type CopyStands,
  type FilesNamed,
  type InstanceId,
  type LandingTold,
  type LineOfWork,
  type OperationId,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import type { CopiesAnswer } from '@omne-harness/workspace-tools'
import { byText, landingWordsOf, reasonText, stageText, whyText } from './words.ts'

const CHANGES_TOLD = 100
const LANDINGS_TOLD = 10
const LANDINGS_LOOKED_AT = 100
const STEPS_TOLD = 20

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

export const UNAVAILABLE: CopiesAnswer = { kind: 'unavailable' }
export const done = (value: object): CopiesAnswer => ({ kind: 'done', value })
export const refused = (
  reason: Extract<CopiesAnswer, { kind: 'refused' }>['reason'],
  detail?: string,
): CopiesAnswer => ({ kind: 'refused', reason, ...(detail !== undefined && { detail }) })

export const filesOf = ({ count, first }: FilesNamed) =>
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
export const at = (ms: number) => new Date(ms).toISOString()

export type Ready = Readonly<{
  copies: WorkspaceCopies<unknown>
  caller: Access<unknown>
  own: LineOfWork
  mine: ReadonlySet<LineOfWork>
}>

const whose = ({ own }: Ready, line: LineOfWork) =>
  line === own ? 'yours' : `dispatched by you, in session ${line}`

function standsText({ own }: Ready, { copy, left, landed, putOff }: CopyStands): string {
  if (putOff !== null) return `put off: ${putOff}`
  const { state, why } = copy
  if (state.kind === 'closed') return `closed: ${whyText(why ?? { kind: 'discarded' })}`
  const isKept = why !== null && state.kind !== 'landing'
  const sentBack =
    copy.line === own ? 'sent back to you' : 'sent back to its session, which is putting it right'
  if (isKept) return `${state.kind === 'rework' ? sentBack : 'not landed'}: ${whyText(why)}`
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

export const landingLine = (ready: Ready, landing: LandingTold) => ({
  landing: landing.landing,
  ...(landing.kind === 'own' && { name: landing.name, of: whose(ready, landing.line!) }),
  at: at(landing.atMs),
  files: filesOf(landing.files),
  ...(landing.isPartly && { only_a_part: true }),
  stands: landingWordsOf(landing.standing),
})

export async function status(ready: Ready): Promise<CopiesAnswer> {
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
      stands: standsText(ready, each),
      ...('count' in each.left && each.left.count > 0 ? { not_landed: filesOf(each.left) } : {}),
    })),
    landings: landings
      .toSorted((one, other) => other.atMs - one.atMs)
      .slice(0, LANDINGS_TOLD)
      .map(each => landingLine(ready, each)),
  })
}

export async function copyOf(ready: Ready, copy: string) {
  const looked = await ready.copies.look(ready.caller, copy as InstanceId)
  if (looked.kind === 'unavailable') return UNAVAILABLE
  if (looked.kind === 'not-permitted' || !looked.copy.isOwn || !ready.mine.has(looked.copy.line))
    return refused('no-such-copy')
  return looked
}

/** Those that changed the copy. The latest is the one that asks, before which it was as it is now. */
export async function stepsFor(
  ports: Pick<AgentSidePorts, 'stepsOf'>,
  asking: AgentAsking,
  { copy }: CopyDetail,
) {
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

export async function showCopy(
  ports: Pick<AgentSidePorts, 'stepsOf'>,
  ready: Ready,
  asking: AgentAsking,
  copy: string,
): Promise<CopiesAnswer> {
  const looked = await copyOf(ready, copy)
  if (looked.kind !== 'read') return looked
  const { copy: detail, changes, places, repositories } = looked
  const isOwn = detail.line === ready.own
  const steps = isOwn ? await stepsFor(ports, asking, detail) : []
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

export async function landingOf(ready: Ready, text: string) {
  const landing = landingId(text)
  if (landing === null) return refused('no-such-landing')
  const told = await ready.copies.landed.told(ready.caller, landing)
  if (told.kind === 'unavailable') return UNAVAILABLE
  if (told.kind !== 'read') return refused('no-such-landing')
  return isMine(ready, told.value)
    ? { kind: 'mine' as const, landing }
    : refused('landing-of-others')
}

export async function showLanding(ready: Ready, text: string): Promise<CopiesAnswer> {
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
