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
  '{ name: the key, label, types, pull?, pullEveryMs? }. When your own tool or protocol emits notifications on demand, omit pull and call ports.notifications.send directly (with defaults: { person: "strong", agent: "off" }, notifications enter the person inbox automatically without manual subscription). When polling an outside feed, pull({ principal, tenant, cursor, ports }) must return { events: [{ id, type, subject: string | null, at: ISO-8601-Z, title, body: string (required, "" if none), locator: null }], cursor: string | null (must be a non-empty string or null, never an object—use JSON.stringify for structured state) }; the host calls pull at least 10000 ms apart while someone subscribes. No function other than pull may appear in the declaration.'
