import type { StateLabel } from '@omne-harness/ui-kit'
import type { WorkspaceCopyBody, WorkspaceOwnCopyBody } from '@omne-harness/workspace-protocol'
import type { ToolCallTold } from '../ports.ts'

export const DISPATCHING_TOOL = 'Agents'
const DISPATCH = 'dispatch'

type Fields = Readonly<Record<string, unknown>>
const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What the person who watches calls a line of work sent out in a copy of its own; null for any other call. */
export function lineNameOf(args: unknown): string | null {
  if (!isFields(args) || args['command'] !== DISPATCH) return null
  const params = args['params']
  if (!isFields(params) || params['isolated'] !== true) return null
  const { name } = params
  return typeof name === 'string' && name.trim() !== '' ? name : null
}

/** The session the work went on in, once the call told how it ended. */
function sessionIn(result: string | null): string | null {
  const from = result?.indexOf('{') ?? -1
  if (result === null || from === -1) return null
  try {
    const told: unknown = JSON.parse(result.slice(from))
    return isFields(told) && typeof told['session'] === 'string' ? told['session'] : null
  } catch {
    return null
  }
}

/** Which copy a call was laid. `untold`: there may be one, but nobody can tell now whose they are. */
export type Laid =
  | Readonly<{ kind: 'none' | 'untold' }>
  | Readonly<{ kind: 'laid'; copy: WorkspaceOwnCopyBody; isOld: boolean }>

type Own = readonly WorkspaceOwnCopyBody[]
type Found = Readonly<{ copy: WorkspaceOwnCopyBody; isOld: boolean }>
type Way = (call: ToolCallTold, free: Own) => Found | null
const now = (copy: WorkspaceOwnCopyBody | undefined): Found | null =>
  copy === undefined ? null : { copy, isOld: false }

const byCallId: Way = ({ callId, session, startedAtMs }, free) =>
  callId === null
    ? null
    : now(
        free.find(
          copy =>
            copy.session?.callId === callId &&
            copy.session.dispatchedBy === session &&
            copy.startedAtMs >= (startedAtMs ?? 0),
        ),
      )

const bySession: Way = (call, free) => {
  const session = sessionIn(call.result)
  return session === null ? null : now(free.find(copy => copy.session?.session === session))
}

const asBefore =
  (before: ReadonlyMap<string, WorkspaceOwnCopyBody>): Way =>
  (call, free) => {
    const known = before.get(call.call ?? '')
    const copy = free.find(each => each.copy === known?.copy)
    if (known === undefined || copy === undefined) return null
    const isOld = copy.session === null
    return { copy: isOld ? { ...copy, session: known.session } : copy, isOld }
  }

const likely = ({ arguments: args, startedAtMs }: ToolCallTold, free: Own): Own =>
  startedAtMs === null
    ? []
    : free.filter(copy => copy.name === lineNameOf(args) && copy.startedAtMs >= startedAtMs)

const byName: Way = (call, free) =>
  call.state === 'working'
    ? now(
        likely(call, free).find(
          ({ session }) => session?.callId === null && session.dispatchedBy === call.session,
        ),
      )
    : null

/** The one place that tells which copy each call was laid, where a copy does not name its call. `before`: what was
 *  told of the calls last. No copy is that of two calls. */
export function copiesLaid(
  calls: readonly ToolCallTold[],
  copies: readonly WorkspaceCopyBody[],
  before: ReadonlyMap<string, WorkspaceOwnCopyBody> = new Map(),
): readonly Laid[] {
  let free: Own = copies
    .filter(copy => copy.kind === 'own')
    .toSorted((one, other) => one.startedAtMs - other.startedAtMs)
  const laid = new Map<ToolCallTold, Laid>()
  for (const way of [byCallId, bySession, asBefore(before), byName])
    for (const call of calls) {
      const found = laid.has(call) ? null : way(call, free)
      if (found === null) continue
      laid.set(call, { kind: 'laid', ...found })
      free = free.filter(({ copy }) => copy !== found.copy.copy)
    }
  return calls.map(
    call =>
      laid.get(call) ?? {
        kind: likely(call, free).some(({ session }) => session === null) ? 'untold' : 'none',
      },
  )
}

const UNDER_WAY = { read: '正在派出去', unread: null, untold: '现在读不到到哪了' } as const
const WHY_NONE = { denied: 'refused', cancelled: 'cancelled', ended: 'unknown' } as const

/** How the call itself stands, where no copy tells more. */
export function callStanding(
  { state, why, brief }: ToolCallTold,
  known: 'read' | 'unread' | 'untold',
): Readonly<{
  state: StateLabel
  why: string | null
}> {
  switch (state) {
    case 'writing':
    case 'working':
      return { state: 'inHand', why: UNDER_WAY[known] }
    case 'completed':
      return { state: 'completed', why: brief }
    case 'failed':
      return { state: 'failed', why: brief }
    case 'no-result':
      return { state: why === null ? 'unknown' : WHY_NONE[why], why: null }
  }
}
