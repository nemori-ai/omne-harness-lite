import {
  memberName,
  type PluginFailureLine,
  type PluginRefusal,
} from '@omne-harness/plugin-protocol'
import { readTenantText, type Rejection } from '@omne-harness/public-contract'
import type { Trouble } from '@omne-harness/shell-contract'

const KEPT = 20

const UNSAID: Rejection = { at: [], given: '', allows: 'the server did not say why' }

export type Clock = () => string

export const systemClock: Clock = () =>
  /* wall-clock: observation-time -- when a refusal was seen, told by the client's clock */ new Date().toISOString()

export type Refusals = Readonly<{
  note(plugin: string, target: string, rejection: Rejection): void
  of(plugin: string): readonly PluginRefusal[]
  clear(plugin: string): void
}>

/** The last refused calls of each plugin, newest last; telling one is told to `noted`. */
export function createRefusals(clock: Clock, noted: () => void): Refusals {
  const kept = new Map<string, PluginRefusal[]>()
  return {
    note(plugin, target, rejection) {
      const list = kept.get(plugin) ?? []
      list.push({ at: clock(), target, rejection })
      kept.set(plugin, list.slice(-KEPT))
      noted()
    },
    of: plugin => kept.get(plugin) ?? [],
    clear: plugin => void kept.delete(plugin),
  }
}

type Calls = Record<string, (...args: unknown[]) => unknown>

const isRequestError = (
  error: unknown,
): error is Error & { target: string; rejection: Rejection } =>
  error instanceof Error &&
  error.name === 'ClientRequestError' &&
  typeof Reflect.get(error, 'target') === 'string' &&
  typeof Reflect.get(error, 'rejection') === 'object'

/** The code of a plugin reads the tenant as text and cannot make a tenant of it: a body refused for naming one in text is sent with the tenant. */
function tenanted(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) return body
  const text = Reflect.get(body, 'tenant') as unknown
  const tenant = typeof text === 'string' ? readTenantText(text) : undefined
  return tenant === undefined ? body : { ...body, tenant }
}

const FOR_A_PERSON: Rejection = {
  at: [],
  given: '',
  allows:
    'only a person does this, in the application itself: a client lent to a plugin does not send it',
}

/** The same client, which does not send what only a person does, and tells each call it did not send and each answer that the request was refused. */
export function recording(
  client: unknown,
  need: string,
  note: (target: string, rejection: Rejection) => void,
  byPerson: () => readonly string[],
): unknown {
  const calls = client as Calls
  return new Proxy(calls, {
    get(target, name) {
      const call = Reflect.get(target, name) as unknown
      if (name === 'observe' || typeof name !== 'string' || typeof call !== 'function') return call
      const sent = async (args: unknown[]): Promise<unknown> => call(...args)
      return (...args: unknown[]) => {
        if (byPerson().includes(name)) {
          note(`${need}/${name}`, FOR_A_PERSON)
          return Promise.resolve({ outcome: 'denied' })
        }
        return sent(args)
          .catch((error: unknown) => {
            const again = args.map(tenanted)
            const named = isRequestError(error) && error.rejection.at[0] === 'tenant'
            if (named && again.some((each, index) => each !== args[index])) return sent(again)
            throw error
          })
          .then(
            answer => {
              const told = answer as { outcome?: unknown; rejection?: Rejection } | undefined
              if (told?.outcome === 'protocol-rejected')
                note(`${need}/${name}`, told.rejection ?? UNSAID)
              return answer
            },
            (error: unknown) => {
              if (isRequestError(error)) note(error.target, error.rejection)
              throw error
            },
          )
      }
    },
  })
}

function failureLineOf(
  trouble: Trouble & { moment: NonNullable<Trouble['moment']> },
  when: string,
): PluginFailureLine {
  const { point, key, id, moment, given } = trouble
  return {
    point,
    key,
    id: id || key || point,
    moment,
    when,
    says: given.trim() || 'it threw',
  }
}

/** What went wrong in an item a plugin put, as that plugin's failures: it was loaded, and then it threw. */
export function failuresOf(
  troubles: readonly Trouble[],
  ownerOf: (trouble: Trouble) => string | undefined,
  seen: Map<string, string>,
  clock: Clock,
): ReadonlyMap<string, readonly PluginFailureLine[]> {
  const now = new Map<string, string>()
  const owned = new Map<string, PluginFailureLine[]>()
  for (const trouble of troubles) {
    if (trouble.moment === undefined) continue
    const plugin = ownerOf(trouble)
    if (plugin === undefined) continue
    const mark = JSON.stringify([plugin, trouble])
    const at = seen.get(mark) ?? clock()
    now.set(mark, at)
    const line = failureLineOf(trouble as Trouble & { moment: NonNullable<Trouble['moment']> }, at)
    owned.set(plugin, [...(owned.get(plugin) ?? []), line])
  }
  seen.clear()
  for (const [mark, at] of now) seen.set(mark, at)
  return owned
}

/** What the host could not read in an item a plugin put, as that plugin's refused, from when it was first seen. */
export function troublesOf(
  troubles: readonly Trouble[],
  ownerOf: (trouble: Trouble) => string | undefined,
  seen: Map<string, string>,
  clock: Clock,
): ReadonlyMap<string, readonly PluginRefusal[]> {
  const now = new Map<string, string>()
  const owned = new Map<string, PluginRefusal[]>()
  for (const trouble of troubles) {
    const plugin = trouble.moment === undefined ? ownerOf(trouble) : undefined
    if (plugin === undefined) continue
    const key = JSON.stringify([plugin, trouble])
    const at = seen.get(key) ?? clock()
    now.set(key, at)
    const { point, key: pointKey, id, at: where, given, allows } = trouble
    const target = memberName({ point, key: pointKey, id: id === '' ? null : id })
    owned.set(plugin, [
      ...(owned.get(plugin) ?? []),
      { at, target, rejection: { at: where, given, allows } },
    ])
  }
  seen.clear()
  for (const [key, at] of now) seen.set(key, at)
  return owned
}
