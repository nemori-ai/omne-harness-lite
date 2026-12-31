import {
  GuestCallEnded,
  GuestFunction,
  type GuestData,
  type GuestHandle,
  type GuestModules,
  type GuestOutcome,
  type GuestValue,
  type HostBridge,
} from '@omne-harness/execution-environment-contract'
import { isBoundPorts, type Bound, type PortAnswer } from '@omne-harness/plugin-protocol'

export type GuestCalls = Readonly<{
  modules: GuestModules
  handle: GuestHandle
  /** How long one call of the guest may run, from when the host makes it. */
  callMs: number
  now(): number
  /** Told how each call settled, for the count of failures in a row, and whether the host did not give what the call asked of a port. */
  settled?: (kind: GuestOutcome['kind'], hostFell: boolean) => void
}>

const ENTRY = '#entry.js'
const encoder = new TextEncoder()

/** The one module evaluated first: it gathers each code module of the plugin under the name of its file. */
export function guestEntry(
  modules: readonly string[],
): Readonly<{ path: string; source: Uint8Array }> {
  const lines = modules.map(
    (path, at) => `export * as m${String(at)} from ${JSON.stringify(`./${path}`)}`,
  )
  return { path: ENTRY, source: encoder.encode(lines.join('\n')) }
}

export const entryName = (modules: readonly string[], path: string): string =>
  `m${String(modules.indexOf(path))}`

function failed(outcome: Exclude<GuestOutcome, { kind: 'answered' }>, callMs: number): Error {
  switch (outcome.kind) {
    case 'threw':
      return new Error(`${outcome.name}: ${outcome.message}`)
    case 'timed-out':
      return new GuestCallEnded(
        'timed-out',
        `the call ran past its time limit of ${String(callMs)} ms`,
      )
    case 'terminated':
      return new GuestCallEnded(
        'terminated',
        'the restricted domain of this tenant stopped while the call ran',
      )
    case 'closed':
      return new Error('the plugin is no longer loaded')
    case 'unavailable':
      return new Error(outcome.reason)
  }
}

type Split = Readonly<{
  args: GuestValue[]
  ports?: Readonly<{ argument: number; field: string }>
  host?: HostBridge
}>

/** The arguments as data; the ports of the call, if one argument carries them, go across the bridge instead. */
function split(args: readonly unknown[]): Split {
  let found: Omit<Split, 'args'> = {}
  const data = args.map((arg, argument): GuestValue => {
    if (typeof arg !== 'object' || arg === null || Array.isArray(arg) || arg instanceof Uint8Array)
      return arg as GuestValue
    const fields = Object.entries(arg)
    const at = fields.find(([, value]) => isBoundPorts(value))
    if (at === undefined) return arg as GuestValue
    const ports = at[1] as Bound['ports']
    const host: HostBridge = async (port, method, input) => {
      const opened = ports[port]
      if (opened === undefined) return { outcome: 'refused', reason: `there is no port ${port}` }
      return (await (opened as unknown as Record<string, (input: unknown) => Promise<unknown>>)[
        method
      ]?.(input)) as GuestData
    }
    found = { ports: { argument, field: at[0] }, host }
    return Object.fromEntries(fields.filter(([field]) => field !== at[0])) as GuestValue
  })
  return { args: data, ...found }
}

const nobody: HostBridge = async () => ({ outcome: 'closed' })

const NOT_GIVEN: readonly unknown[] = [
  'refused',
  'unavailable',
  'unknown',
] satisfies PortAnswer['outcome'][]

/** The bridge of one call, seen from the host's side: what the guest says of its ports is not asked. */
function watched(bridge: HostBridge) {
  let notGiven = false
  let owed = 0
  const host: HostBridge = async (port, method, input) => {
    owed += 1
    try {
      const answer = await bridge(port, method, input)
      notGiven ||= NOT_GIVEN.includes(Reflect.get(Object(answer), 'outcome'))
      return answer
    } finally {
      owed -= 1
    }
  }
  return {
    host,
    hostFell: (kind: GuestOutcome['kind']) => notGiven || (kind === 'timed-out' && owed > 0),
  }
}

/** A value from the guest as the host uses it: each function handle is a function that calls the guest, asynchronously. */
export function hosted(calls: GuestCalls, value: GuestValue): unknown {
  if (value instanceof Uint8Array) return value
  if (value instanceof GuestFunction) return proxyOf(calls, value)
  if (Array.isArray(value)) return value.map((each: GuestValue) => hosted(calls, each))
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([name, each]) => [name, hosted(calls, each)]),
    )
  return value
}

function proxyOf(calls: GuestCalls, fn: GuestFunction): (...args: unknown[]) => Promise<unknown> {
  return async (...given: unknown[]) => {
    const { args, ports, host: bridge } = split(given)
    const { host, hostFell } = watched(bridge ?? nobody)
    const outcome = await calls.modules.call(calls.handle, fn, args, {
      deadlineMs: calls.now() + calls.callMs,
      host,
      ...(ports === undefined ? {} : { ports }),
    })
    calls.settled?.(outcome.kind, hostFell(outcome.kind))
    if (outcome.kind !== 'answered') throw failed(outcome, calls.callMs)
    return hosted(calls, outcome.value)
  }
}
