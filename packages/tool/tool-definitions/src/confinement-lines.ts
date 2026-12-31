import type {
  CommandOutcome,
  ConfinementReport,
} from '@omne-harness/execution-environment-contract'

const times = (count: number) => (count === 1 ? '' : ` (${count} times)`)
type Denied = Extract<ConfinementReport['denied'], { kind: 'seen' }>['what'][number]

const ON_THE_COMPUTER = 'outside: "host"'
const BY_ITSELF = '*:'

function act(denied: Denied): string {
  if (denied.doing === 'service') return `use ${denied.name}`
  if (denied.doing === 'socket') return `connect to the socket ${JSON.stringify(denied.path)}`
  if (denied.doing !== 'connect') return `${denied.doing} ${JSON.stringify(denied.path)}`
  return denied.to.startsWith(BY_ITSELF)
    ? `connect by itself to port ${denied.to.slice(BY_ITSELF.length)} of another machine; programs here get out only by the proxy in HTTPS_PROXY and ALL_PROXY`
    : `connect to ${denied.to}`
}
const nextOf = (next: string | undefined) => (next === undefined ? '' : `; ${next}`)

const FILES_SHOWN = 5
const BY_HABIT = /\/\.CFUserTextEncoding$|^(?:\/private)?\/var\/folders\/|\/node_modules\/\.bin\//u

/** Of the files, those the program itself complained of; where it named none and nothing else is told, the first few. */
function tellingOf(denied: readonly Denied[], printed: string, isTold: boolean): readonly Denied[] {
  const isFile = (each: Denied) =>
    (each.doing === 'read' || each.doing === 'write') && each.secret !== true
  const words = new Set(printed.split(/[\s"'`:,()]+/u).map(word => word.replace(/^.*\//u, '')))
  const isNamed = (each: Denied) =>
    'path' in each && words.has(each.path.slice(each.path.lastIndexOf('/') + 1))
  const files = denied.filter(each => 'path' in each && !BY_HABIT.test(each.path))
  const sure = denied.filter(each => !isFile(each) || (files.includes(each) && isNamed(each)))
  return sure.length > 0 || isTold ? sure : files.slice(0, FILES_SHOWN)
}

/** What the system itself refused: told where the command failed alone, for a program tries much that it does without. */
function deniedLines(
  denied: readonly Denied[],
  printed: string,
  isTold: boolean,
  canAsk: boolean,
): readonly string[] {
  const what = tellingOf(denied, printed, isTold)
  if (what.length === 0) return []
  const lines = what.map(each => {
    const isPort = each.doing === 'connect' && !each.to.startsWith(BY_ITSELF)
    const next = isPort
      ? `make the call again with outside: "${each.to}", and the user is asked`
      : 'next' in each
        ? each.next
        : undefined
    return `sandbox blocked: ${act(each)}${canAsk ? nextOf(next) : ''}`
  })
  const isMore = what.some(each => each.doing !== 'connect' || each.to.startsWith(BY_ITSELF))
  return canAsk && isMore
    ? [
        ...lines,
        `sandbox: a command writes in its working directory and $TMPDIR. If the work truly needs what was blocked, make the call again with ${ON_THE_COMPUTER}, and the user is asked.`,
      ]
    : lines
}

const LOOKS_REFUSED = /not permitted|denied|EPERM|EACCES/iu
const NOT_SEEN =
  'sandbox: this ran in the sandbox, and whether the system refused it anything was not observed. "Operation not permitted" above comes from the sandbox: outside the working directory nothing is written, and keys and sign-ins are not read.'

/** What the sandbox let through, stopped and did not give, and what to do about it. `printed`: what the command wrote.
 *  `canAsk`: the call has an argument that says what it needs of the outside. */
export function confinementLines(
  outcome: CommandOutcome | undefined,
  printed: string,
  canAsk = true,
): readonly string[] {
  const report = outcome?.confinement
  if (outcome === undefined || report === undefined) return []
  const { reached, unreached, refused, local, denied, missing, more } = report
  const isDone =
    outcome.kind === 'completed' && outcome.exit.kind === 'code' && outcome.exit.code === 0
  const unseen = canAsk
    ? `${NOT_SEEN} What needs the computer itself is run with ${ON_THE_COMPUTER}.`
    : NOT_SEEN
  return [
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
    ...(isDone || denied.kind !== 'seen'
      ? []
      : deniedLines(denied.what, printed, refused.length > 0, canAsk)),
    ...missing.map(each => `sandbox did not give: ${each}`),
    ...(more === true ? ['sandbox: there is more than is listed here'] : []),
    ...(isDone || denied.kind === 'seen' || !LOOKS_REFUSED.test(printed) ? [] : [unseen]),
  ]
}

/** Why a command never began: the sandbox could not be made for it, and it does not run without one. */
export const neverBegan = (outcome: CommandOutcome | undefined): string | undefined =>
  outcome?.kind === 'failed' && outcome.reason === 'unavailable'
    ? outcome.confinement?.missing[0]
    : undefined
