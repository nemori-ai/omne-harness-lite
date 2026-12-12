import {
  isIntakeSourceName,
  type IntakeEntry,
  type IntakeSource,
} from '@omne-harness/live-contract'
import type { GuestForm } from '@omne-harness/plugin-host-local'
import { callerBound } from '@omne-harness/plugin-protocol'

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const said = (error: unknown) => (error instanceof Error ? error.message : String(error))

export type GuestSourceTimers = Readonly<{ every(ms: number, run: () => void): () => void }>

const SYSTEM_TIMERS: GuestSourceTimers = {
  every(ms, run) {
    const handle = setInterval(run, ms)
    handle.unref()
    return () => clearInterval(handle)
  },
}

type Pull = (input: Readonly<Record<string, unknown>>) => Promise<unknown>
type Declared = Readonly<{
  name: string
  label: string
  enabled: boolean
  carry?: number
  pull: Pull
  every: number
}>

const isCarry = (value: unknown): value is number | undefined =>
  value === undefined || (Number.isSafeInteger(value) && Number(value) >= 1)

/** The one function a source of a plugin gives; it throws when pull is none, or when another member is a function. */
function pullOf(made: Readonly<Record<string, unknown>>): Pull {
  if (typeof made['pull'] !== 'function')
    throw new TypeError(
      'pull is no function: the code of a plugin runs only while it is called, so a source of a plugin gives pull, not start',
    )
  const other = Object.keys(made).find(
    field => field !== 'pull' && typeof made[field] === 'function',
  )
  if (other !== undefined)
    throw new TypeError(`${other} is a function: a source takes no function but pull`)
  return made['pull'] as Pull
}

/** The declaration the code of a plugin gives, checked; it throws saying what is wrong. */
function declarationOf(made: unknown, key: string, intervalMs: number): Declared {
  if (!isRecord(made))
    throw new TypeError(
      'the code gives the declaration of a source: { name, label, enabled, carry?, pull, pullEveryMs? }',
    )
  const { name, label, enabled, carry, pullEveryMs } = made
  if (name !== key || !isIntakeSourceName(key))
    throw new TypeError(`the name of the source is not its key ${JSON.stringify(key)}`)
  if (typeof label !== 'string' || label === '') throw new TypeError('label is no text')
  if (typeof enabled !== 'boolean') throw new TypeError('enabled is no boolean')
  if (!isCarry(carry)) throw new TypeError('carry is no whole number from 1 up')
  return {
    name: key,
    label,
    enabled,
    ...(carry === undefined ? {} : { carry }),
    pull: pullOf(made),
    every: everyOf(pullEveryMs, intervalMs),
  }
}

/** How often a source is pulled: as often as it asks, but never more often than the least interval. */
function everyOf(pullEveryMs: unknown, intervalMs: number): number {
  if (pullEveryMs === undefined) return intervalMs
  if (!Number.isSafeInteger(pullEveryMs) || Number(pullEveryMs) <= 0)
    throw new TypeError('pullEveryMs is no whole number of milliseconds')
  return Math.max(intervalMs, Number(pullEveryMs))
}

/** Starts pulling for one call: at once and on each interval, never while a pull is still out, until it is stopped. */
function pulling(pull: Pull, every: number, timers: GuestSourceTimers): IntakeSource['start'] {
  return host => {
    let cursor: unknown = null
    let busy = false
    let stopped = false
    const { principal, tenant, session, member } = host
    const answered = (answer: unknown) => {
      if (stopped) return
      if (!isRecord(answer)) return host.fail('its pull answered no { entry?, cursor }')
      cursor = answer['cursor'] ?? null
      if (answer['entry'] !== undefined) host.emit(answer['entry'] as IntakeEntry)
    }
    const tick = async () => {
      if (busy || stopped) return
      busy = true
      try {
        answered(await pull({ principal, tenant, session, member, cursor }))
      } catch (error) {
        if (!stopped) host.fail(`its pull failed: ${said(error)}`)
      } finally {
        busy = false
      }
    }
    const cancel = timers.every(every, () => void tick())
    void tick()
    return () => {
      stopped = true
      cancel()
    }
  }
}

/** How the code of a tenant's plugin becomes an input source: it runs only while called, so it gives a pull, not a
 * start; the host pulls as the member who pressed call, so through its ports it does no more than that member may. */
export function intakeGuestForm({
  intervalMs,
  timers = SYSTEM_TIMERS,
}: Readonly<{ intervalMs: number; timers?: GuestSourceTimers }>): GuestForm {
  return (made, context) => {
    const { pull, every, ...declared } = declarationOf(made, context.key, intervalMs)
    const bound = callerBound({ pull }, { argument: 0, field: 'principal' }, context.bind) as {
      pull: Pull
    }
    const source: IntakeSource = { ...declared, start: pulling(bound.pull, every, timers) }
    return source
  }
}

export const INTAKE_GIVES =
  '{ name: the key, label, enabled, carry?, pull, pullEveryMs? }. carry is how many of its latest entries go with the next handing to the session spawned, 1 unless it says. While a call runs with this source on, the host calls pull({ principal, tenant, session, member, cursor, ports }) as the member who pressed call (principal is theirs in the tenant, and the ports act as them) no more often than pullEveryMs and at least 2000 ms apart; it answers { entry?: { text, contents?, wake?, quiet? }, cursor }: contents is a list of up to 8 content references, the text or the contents may be empty but not both, wake: true hands the entry to the session spawned at once instead of with the next handing, quiet: true keeps the text for the session spawned without sending it into the open voice call, and the cursor comes back with the next pull. A pull that throws or answers something else stops the source for that call. A function other than pull is refused.'

export const INTAKE_GUEST_EXAMPLE = [
  '{"point":"live.intake-sources","key":"notes.ticker","module":"source.js","export":"source"}',
  'source.js:',
  'export function source() {',
  '  return {',
  '    name: "notes.ticker",',
  '    label: "Ticker",',
  '    enabled: false,',
  '    pullEveryMs: 5000,',
  '    pull: async ({ cursor }) => ({ entry: { text: `tick ${(cursor ?? 0) + 1}` }, cursor: (cursor ?? 0) + 1 }),',
  '  }',
  '}',
].join('\n')
