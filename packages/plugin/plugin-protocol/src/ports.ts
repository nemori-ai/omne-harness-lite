import { misfitText } from '@omne-harness/shape'
import { portMisfit, type PortGuard } from './failure.ts'

/** What crosses a port: data alone, so that where the code of a plugin runs is not part of the contract. */
export type PortData =
  | null
  | boolean
  | number
  | string
  | readonly PortData[]
  | Readonly<{ [key: string]: PortData }>

export type PortAnswer =
  | Readonly<{ outcome: 'done'; value: PortData }>
  | Readonly<{ outcome: 'refused'; reason: string }>
  | Readonly<{ outcome: 'unavailable'; reason: string }>
  | Readonly<{ outcome: 'unknown' }>
  | Readonly<{ outcome: 'closed' }>

/** One port: each method takes one piece of data and answers one. There is no place for a tenant, a principal or a function. */
export type Port = Readonly<Record<string, (input: PortData) => Promise<PortAnswer>>>

/** What the owner of a port places: given the caller of one call, the port that acts as that caller, and `ended`, aborted once that call is over. Only the loader calls it. */
export type PortFactory<Caller> = (caller: Caller, ended?: AbortSignal) => Port

export type Bound = Readonly<{ ports: Readonly<Record<string, Port>>; close(): void }>

const plain = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function copyOf(value: unknown): PortData | undefined {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (Array.isArray(value)) {
    const items = value.map(copyOf)
    return items.includes(undefined) ? undefined : (items as PortData[])
  }
  if (typeof value !== 'object' || !plain(value)) return undefined
  const entries = Object.entries(value).map(([key, item]) => [key, copyOf(item)] as const)
  return entries.some(([, item]) => item === undefined)
    ? undefined
    : (Object.fromEntries(entries) as Readonly<{ [key: string]: PortData }>)
}

/** What a domain answered, as a copy: nothing the plugin holds afterwards is the domain's own. */
function answerOf(name: string, answer: PortAnswer): PortAnswer {
  switch (answer.outcome) {
    case 'done': {
      const value = copyOf(answer.value)
      return value === undefined
        ? { outcome: 'unavailable', reason: `${name} answered what is not data` }
        : { outcome: 'done', value }
    }
    case 'refused':
    case 'unavailable':
      return { outcome: answer.outcome, reason: String(answer.reason) }
    case 'unknown':
    case 'closed':
      return { outcome: answer.outcome }
  }
}

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const opened = new WeakSet<object>()

/** Whether a value is the ports of a call as `bindPorts` opened them: what a guest may reach across its bridge. */
export const isBoundPorts = (value: unknown): value is Bound['ports'] =>
  typeof value === 'object' && value !== null && opened.has(value)

export type PortStanding = 'allowed' | 'not-allowed' | 'unreadable'

export type PortCallGuard = Readonly<{
  guard(port: string, method: string): PortGuard | undefined
  onMisfit(port: string, method: string, says: string): void
  standing?(port: string): Promise<PortStanding> | undefined
}>

async function unallowed(
  callGuard: PortCallGuard | undefined,
  port: string,
): Promise<PortAnswer | null> {
  const standing = await callGuard?.standing?.(port)
  if (standing === undefined || standing === 'allowed') return null
  return standing === 'unreadable'
    ? { outcome: 'unavailable', reason: `whether ${port} is allowed cannot be read now` }
    : {
        outcome: 'refused',
        reason: `not-allowed: the person has not let this plugin use ${port}; they can on its page in Assets`,
      }
}

function guardedRefusal(
  callGuard: PortCallGuard | undefined,
  port: string,
  method: string,
  data: PortData,
): PortAnswer | null {
  if (callGuard === undefined) return null
  const guard = callGuard.guard(port, method)
  if (guard === undefined) return null
  const unfit = portMisfit(guard, data)
  if (unfit === null) return null
  const reason = misfitText(unfit)
  callGuard.onMisfit(port, method, reason)
  return { outcome: 'refused', reason }
}

/** The ports of one call, opened as its caller. Closed, each method answers `closed` and no domain is called. */
export function bindPorts<Caller>(
  factories: Readonly<Record<string, () => PortFactory<Caller> | undefined>>,
  caller: Caller,
  callGuard?: PortCallGuard,
): Bound {
  const ended = new AbortController()
  const portOf = (name: string, factory: () => PortFactory<Caller> | undefined): Port =>
    new Proxy(Object.freeze({}), {
      get: (_target, method) =>
        typeof method !== 'string' || method === 'then'
          ? undefined
          : async (input: unknown): Promise<PortAnswer> => {
              if (ended.signal.aborted) return { outcome: 'closed' }
              const data = copyOf(input)
              if (data === undefined) return { outcome: 'refused', reason: 'the input is not data' }
              const refused = guardedRefusal(callGuard, name, method, data)
              if (refused !== null) return refused
              const kept = await unallowed(callGuard, name)
              if (kept !== null) return kept
              if (ended.signal.aborted) return { outcome: 'closed' }
              const made = factory()
              if (made === undefined)
                return { outcome: 'unavailable', reason: `${name} is not there now` }
              try {
                const call = made(caller, ended.signal)[String(method)]
                if (call === undefined)
                  return { outcome: 'refused', reason: `${name} has no method ${String(method)}` }
                return answerOf(name, await call(data))
              } catch (error) {
                return { outcome: 'unavailable', reason: reasonOf(error) }
              }
            },
    }) as Port
  const ports = Object.freeze(
    Object.fromEntries(Object.entries(factories).map(([name, made]) => [name, portOf(name, made)])),
  )
  opened.add(ports)
  return { ports, close: () => ended.abort() }
}
