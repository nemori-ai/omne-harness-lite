import type { LiveNotOpened, ModelFault } from '@omne-harness/model-contract'
import { said, statusFault } from '../termination.ts'
import { namedFault } from '../upstream-codes.ts'

/** A session the upstream said no to: what the call ends with, what the device is told, and whether to ask again
 *  with a shorter history, which is only when the no is about what the session was to open with. */
export type LiveRefusal = Readonly<{ fault: ModelFault; reason: LiveNotOpened; shorter: boolean }>

const MODEL_CODES: ReadonlySet<unknown> = new Set(['invalid_model', 'model_not_found'])
const ABOUT_CONTENT: ReadonlySet<number> = new Set([400, 413, 422])

type Said = Readonly<{ code: unknown; param: string | null; message: string | null }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)

function saidIn(body: string): Said {
  let parsed: unknown = null
  try {
    parsed = JSON.parse(body)
  } catch {
    // A body that is not JSON names nothing.
  }
  const error = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : {}
  return { code: error.code, param: textOf(error.param), message: textOf(error.message) }
}

function reasonOf(status: number, { code, param }: Said, fault: ModelFault): LiveNotOpened {
  if (MODEL_CODES.has(code) || param === 'session.model') return 'model'
  if (fault.exhausted === true) return 'quota'
  if (fault.throttled === true) return 'throttled'
  if (fault.cause === 'credential') return 'credential'
  if (fault.cause === 'upstream-unavailable') return 'upstream'
  const content =
    code === 'invalid_json' || (param !== null && /^session\.(input|instr)/u.test(param))
  return ABOUT_CONTENT.has(status) && content ? 'content' : 'unknown'
}

export function liveRefusal(status: number, body: string): LiveRefusal {
  const error = saidIn(body)
  const named = namedFault(status, body) ?? statusFault(status, `http-${status}`)
  const words = [error.param, error.message].filter(each => each !== null).join(': ')
  const fault = said(named, words === '' ? null : words)
  const reason = reasonOf(status, error, fault)
  const { param } = error
  const shorter =
    ABOUT_CONTENT.has(status) &&
    (reason === 'content' || reason === 'unknown') &&
    (param === null || param.startsWith('session.input'))
  return { fault, reason, shorter }
}
