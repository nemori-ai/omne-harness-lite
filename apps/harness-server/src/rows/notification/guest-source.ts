import { sourceProblem } from '@omne-harness/notification-contract'
import { SOURCES_CALLER } from '@omne-harness/notification-cordis-contract/cordis'
import type { GuestForm } from '@omne-harness/plugin-host-local'
import { callerBound } from '@omne-harness/plugin-protocol'

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** Where under `value` a function is, its own top-level `pull` aside, or null. */
function functionAt(value: unknown, path: readonly string[]): string | null {
  if (typeof value === 'function') return path.join('.')
  if (!isRecord(value)) return null
  for (const [name, each] of Object.entries(value)) {
    if (path.length === 0 && name === 'pull') continue
    const found = functionAt(each, [...path, name])
    if (found !== null) return found
  }
  return null
}

/** How the code of a plugin becomes a source: its pull is called as the point's caller, with the ports of that principal. */
export const sourceGuestForm: GuestForm = (made, context) => {
  if (!isRecord(made) || Array.isArray(made))
    throw new TypeError(
      'the code gives the declaration of a source: { name, label, types, pull?, pullEveryMs? }',
    )
  if (made['name'] !== context.key)
    throw new TypeError(`the name of the source is not its key ${JSON.stringify(context.key)}`)
  const other = functionAt(made, [])
  if (other !== null)
    throw new TypeError(
      `${other} is a function: a source takes no function but pull, for a function of a plugin answers later and a check that answers later always holds`,
    )
  const problem = sourceProblem(made)
  if (problem !== null) throw new TypeError(problem)
  return callerBound(made, SOURCES_CALLER, context.bind)
}

export const SOURCES_GIVES =
  '{ name: the key, label, types, pull?, pullEveryMs? }. pull({ principal, tenant, cursor, ports }) answers { events: [{ id, type, subject, at, title, body, locator }], cursor }, the events since cursor oldest first; the host calls it no more often than pullEveryMs and at least 10000 ms apart, while someone subscribes. A function other than pull is refused.'
