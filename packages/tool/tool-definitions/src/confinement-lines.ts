import type {
  CommandOutcome,
  ConfinementReport,
} from '@omne-harness/execution-environment-contract'

const times = (count: number) => (count === 1 ? '' : ` (${count} times)`)
const act = (denied: Extract<ConfinementReport['denied'], { kind: 'seen' }>['what'][number]) =>
  denied.doing === 'connect'
    ? `connect to ${denied.to}`
    : `${denied.doing === 'socket' ? 'connect to the socket' : denied.doing} ${JSON.stringify(denied.path)}`
const nextOf = (next: string | undefined) => (next === undefined ? '' : `; ${next}`)

const NOT_SEEN =
  'sandbox: this ran in the sandbox, and whether the system refused it anything was not observed. "Operation not permitted" above comes from the sandbox: outside the working directory nothing is written, and keys and sign-ins are not read. What needs the computer itself is run with outside: "host".'

/** What the sandbox let through, stopped and did not give, and what to do about it. Nothing where there is nothing to say. */
export function confinementLines(outcome: CommandOutcome | undefined): readonly string[] {
  const report = outcome?.confinement
  if (outcome === undefined || report === undefined) return []
  const { reached, unreached, refused, local, denied, missing, more } = report
  const lines = [
    ...reached.map(
      ({ to, times: count, sentBytes, receivedBytes }) =>
        `sandbox connected: ${to}${times(count)} sent_bytes=${sentBytes} received_bytes=${receivedBytes}`,
    ),
    ...(local.length === 0 ? [] : [`sandbox open ports of this computer: ${local.join(', ')}`]),
    ...unreached.map(
      ({ to, times: count, why }) =>
        `sandbox let through, but not reached: ${to}${times(count)}: ${why}`,
    ),
    ...refused.map(
      ({ to, times: count, why, next }) =>
        `sandbox blocked: ${to}${times(count)}: ${why}${nextOf(next)}`,
    ),
    ...(denied.kind === 'seen'
      ? denied.what.map(
          each => `sandbox blocked: ${act(each)}${nextOf('next' in each ? each.next : undefined)}`,
        )
      : []),
    ...missing.map(each => `sandbox did not give: ${each}`),
    ...(more === true ? ['sandbox: there is more than is listed here'] : []),
  ]
  const isDone =
    outcome.kind === 'completed' && outcome.exit.kind === 'code' && outcome.exit.code === 0
  return isDone || denied.kind === 'seen' ? lines : [...lines, NOT_SEEN]
}

/** Why a command never began: the sandbox could not be made for it, and it does not run without one. */
export const neverBegan = (outcome: CommandOutcome | undefined): string | undefined =>
  outcome?.kind === 'failed' && outcome.reason === 'unavailable'
    ? outcome.confinement?.missing[0]
    : undefined
