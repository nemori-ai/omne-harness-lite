import type { StateLabel } from '@omne-harness/ui-kit'
import type { WorkspaceCopyBody, WorkspaceOwnCopyBody } from '@omne-harness/workspace-protocol'
import type { ToolCallTold } from '../ports.ts'

/** The tool work is sent out with, and the command of it that does. */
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

/** The copy the call was laid: that of the session it told of, else the latest of its name this session sent out. */
export function copyOf(
  call: ToolCallTold,
  copies: readonly WorkspaceCopyBody[],
): WorkspaceOwnCopyBody | null {
  const name = lineNameOf(call.arguments)
  const mine = copies
    .filter(copy => copy.kind === 'own')
    .filter(copy => copy.session?.dispatchedBy === call.session && copy.name === name)
    .toSorted((one, other) => other.startedAtMs - one.startedAtMs)
  const session = sessionIn(call.result)
  return mine.find(copy => copy.session?.session === session) ?? mine[0] ?? null
}

const WHY_NONE = { denied: 'refused', cancelled: 'cancelled', ended: 'unknown' } as const

/** How the call itself stands, where no copy tells more. */
export function callStanding(
  { state, why, brief }: ToolCallTold,
  isKnown: boolean,
): Readonly<{
  state: StateLabel
  why: string | null
}> {
  switch (state) {
    case 'writing':
    case 'working':
      return { state: 'inHand', why: isKnown ? '正在派出去' : null }
    case 'completed':
      return { state: 'completed', why: brief }
    case 'failed':
      return { state: 'failed', why: brief }
    case 'no-result':
      return { state: why === null ? 'unknown' : WHY_NONE[why], why: null }
  }
}
