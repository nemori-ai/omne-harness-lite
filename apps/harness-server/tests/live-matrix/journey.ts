import { textsOf } from '../support/texts.ts'
import type { Lost } from './cache-cells.ts'
import { fitsBudget } from './measure.ts'

// The real journey of the cache: one session of the release walks to a compaction and a fork on a real upstream.
// It gives the readings of a version, in the names the offline suite gives them, and judges no regression.

export type JourneyOptions = Readonly<{
  budgetUsd: number
  out: string
  model: string
  /** The share of the window a compaction is due at: the release's own would take a journey many times as dear. */
  triggerPercent: string
  /** How a chain is kept warm; absent: the release's own. */
  keepAlive?: Readonly<{ marginMs?: number; most?: number }>
  /** How many files the session may read before the journey gives up on a compaction. */
  files: number
}>

export const JOURNEY_USAGE =
  'usage: OPENROUTER_API_KEY=<key> pnpm run live-journey --budget-usd <dollars> --out <directory> [--model <route>] [--trigger-percent <1-100>] [--files <count>] [--keep-alive-margin-ms <ms>] [--keep-alive-most <count>]'

/** The options of a run; a run without a budget or a place for what it captures is refused. */
export function journeyOptions(args: readonly string[], model: string): JourneyOptions {
  let budgetUsd = Number.NaN
  let out: string | undefined
  let route = model
  let triggerPercent = '30'
  let keepAlive: { marginMs?: number; most?: number } | undefined
  let files = 24
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index]
    const value = (): string => {
      const given = args[(index += 1)]
      if (given === undefined) throw new Error(`${String(flag)} needs a value`)
      return given
    }
    if (flag === '--budget-usd') budgetUsd = Number(value())
    else if (flag === '--out') out = value()
    else if (flag === '--model') route = value()
    else if (flag === '--trigger-percent') triggerPercent = value()
    else if (flag === '--keep-alive-margin-ms')
      keepAlive = { ...keepAlive, marginMs: Number(value()) }
    else if (flag === '--keep-alive-most') keepAlive = { ...keepAlive, most: Number(value()) }
    else if (flag === '--files') files = Number(value())
    else throw new Error(`unknown argument ${String(flag)}`)
  }
  if (!Number.isFinite(budgetUsd) || !(budgetUsd > 0))
    throw new Error('--budget-usd <dollars> is required and must be positive')
  if (out === undefined) throw new Error('--out <directory> is required')
  if (!Number.isInteger(files) || files < 1) throw new Error('--files must be a whole number')
  return {
    budgetUsd,
    out,
    model: route,
    triggerPercent,
    files,
    ...(keepAlive === undefined ? {} : { keepAlive }),
  }
}

/** One model request of the journey, as the usage records of the product give it. */
export type JourneyRequest = Readonly<{
  chain: 'main' | 'child'
  at: string | null
  purpose: string
  input: number
  read: number
  written: number
  /** What the cache account says was lost; null when the request has no measured account. */
  lost: Lost | null
  costUsd: number | null
  /** How the product says it ended; `pending` while it has not. */
  outcome: 'pending' | 'completed' | 'interrupted' | 'failed'
  /** Model sent it only to read the entry of the chain again: it is no request of the consumer's. */
  keepAlive?: true
}>

/** One call a session answered by refusing it: the command is closed to the session where it called it. */
export type Refused = Readonly<{
  session: string
  chain: JourneyRequest['chain']
  tool: string
  command: string | null
}>

export type Walker = Readonly<{
  /** One turn of the person, waited to the end of the Run it starts. */
  say(text: string): Promise<void>
  /** Every model request so far: of the session, and of the sessions it dispatched. */
  requests(): Promise<readonly JourneyRequest[]>
  /** Every call so far that was refused, of the same sessions. */
  refused(): Promise<readonly Refused[]>
}>

export type Reach = 'compaction' | 'fork'
export type Walked = Readonly<{
  outcome: 'walked' | 'not-reached' | 'stopped'
  /** What the journey did not walk to. */
  missing: readonly Reach[]
  turns: number
  /** What the upstream reported the requests cost; null once a request reported none. */
  spentUsd: number | null
  requests: readonly JourneyRequest[]
  refused: readonly Refused[]
}>

const PER_TURN = 2
const fileName = (index: number): string => `big-${String(index).padStart(2, '0')}.txt`

/** The turn that reads the next files whole: what fills the window up to a compaction. */
export function readingTurn(from: number): string {
  const names = Array.from({ length: PER_TURN }, (_, index) => fileName(from + index))
  return `只在这个工作目录里做：用 Files 把 ${names.join('、')} 逐个完整读出来（一次读一个，读全文，不要用 Shell），每个只回一句它的最后一行是什么。`
}
// The fork this turn is there for names no model and no effort: one that names an effort is read by the upstream
// only up to the system prompt, and the reading of the forked session would then tell nothing of the fork itself.
export const FORK_TURN =
  '只在这个工作目录里做：用 Agents 的 dispatch 以 spawn 方式派一个子 agent（不要另外指定 model 和 effort），让它数 small.txt 里出现了多少次 compare 这个词并报告给你；拿到报告后把数字告诉我。'
export const CLOSING_TURN = '用一句话说说 small.txt 里有几行。'

const WORDS =
  'sort merge heap quick bubble insert select radix bucket shell stable order compare swap pivot partition array index value key node leaf root tree depth pass round step time space linear square log bound worst best mean case input output list queue stack'.split(
    ' ',
  )

/** The files of the workspace, the same in every run: the big ones by name, and the small one the fork counts in. */
export function journeyFiles(count: number): Readonly<Record<string, string>> {
  let seed = 20261207
  const next = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0)
  const files: Record<string, string> = {}
  for (let file = 1; file <= count; file += 1) {
    const lines: string[] = []
    for (let line = 1; line <= 800; line += 1) {
      const words = Array.from({ length: 10 }, () => WORDS[next() % WORDS.length] ?? '')
      lines.push(`${String(file)}-${String(line)} ${words.join(' ')}`)
    }
    files[fileName(file)] = `${lines.join('\n')}\n`
  }
  files['small.txt'] = 'alpha compare beta compare gamma\ncompare delta\n'
  return files
}

/**
 * Whether the product told of a request all it will. A request of the walk's own costs something, and its cost
 * is waited for. A keep-alive is told once it ended: one Model gave up before it went out never costs anything.
 */
export const isTold = (request: JourneyRequest): boolean =>
  request.keepAlive === true ? request.outcome !== 'pending' : request.costUsd !== null

/**
 * What the walk has spent. A keep-alive with no cost has no cost of its own to add: it is Model's
 * own request, bounded by what it reads, and the walk is not held up by one. A request of the walk's own without
 * a cost leaves the spend unknown, and the walk stops rather than go on blind.
 */
function spentOf(requests: readonly JourneyRequest[]): number | null {
  let sum = 0
  for (const request of requests) {
    if (request.costUsd !== null) sum += request.costUsd
    else if (request.keepAlive !== true) return null
  }
  return sum
}

const reachedOf = (requests: readonly JourneyRequest[]): Readonly<Record<Reach, boolean>> => ({
  compaction: requests.some(request => request.purpose === 'summary'),
  fork: requests.some(request => request.chain === 'child'),
})

/**
 * Walks the journey: turns that read files until a compaction, a turn that forks, a closing turn. A turn starts
 * only while what was spent plus the dearest turn so far stays within the budget; a cost not reported stops it too.
 */
export async function walk(
  walker: Walker,
  options: Readonly<{ budgetUsd: number; files: number }>,
): Promise<Walked> {
  let requests: readonly JourneyRequest[] = []
  let spent: number | null = 0
  let dearest = 0
  let turns = 0
  const turn = async (text: string): Promise<boolean> => {
    if (!fitsBudget(spent, dearest, options.budgetUsd)) return false
    await walker.say(text)
    turns += 1
    requests = await walker.requests()
    const now = spentOf(requests)
    if (now !== null && spent !== null) dearest = Math.max(dearest, now - spent)
    spent = now
    return true
  }
  const ended = async (
    outcome: Walked['outcome'],
    missing: readonly Reach[] = [],
  ): Promise<Walked> => ({
    outcome,
    missing,
    turns,
    spentUsd: spent,
    requests,
    refused: await walker.refused(),
  })
  for (let from = 1; from <= options.files && !reachedOf(requests).compaction; from += PER_TURN)
    if (!(await turn(readingTurn(from)))) return ended('stopped')
  for (const text of [FORK_TURN, CLOSING_TURN]) if (!(await turn(text))) return ended('stopped')
  const reached = reachedOf(requests)
  const missing = (['compaction', 'fork'] as const).filter(each => !reached[each])
  return ended(missing.length === 0 ? 'walked' : 'not-reached', missing)
}

const REFUSAL = /^([^:\n]+): (?:this tool|the command "([^"\n]+)") is not available here: /u

/** The tool and command of a tool result that refuses a call for what the session is; null for any other result. */
export function refusedCommandOf(text: string): Pick<Refused, 'tool' | 'command'> | null {
  const [, tool, command] = REFUSAL.exec(text) ?? []
  return tool === undefined ? null : { tool, command: command ?? null }
}

/** The refused calls among the history entries of one session, in their order. */
export function refusedIn(
  entries: readonly Readonly<{ kind: string; payload: unknown }>[],
  session: string,
  chain: Refused['chain'],
): readonly Refused[] {
  return entries.flatMap(entry => {
    if (entry.kind !== 'message.tool') return []
    const refused = refusedCommandOf(textsOf(entry.payload).join('\n'))
    return refused === null ? [] : [{ session, chain, ...refused }]
  })
}

/** Each command one session was refused more than once, with how many times, in the order first refused. */
export function repeatedOf(
  refused: readonly Refused[],
): readonly (Refused & Readonly<{ times: number }>)[] {
  const times = new Map<string, Refused & { times: number }>()
  for (const each of refused) {
    const key = JSON.stringify([each.session, each.tool, each.command])
    const seen = times.get(key)
    if (seen === undefined) times.set(key, { ...each, times: 1 })
    else seen.times += 1
  }
  return [...times.values()].filter(each => each.times > 1)
}

export type Reading = Readonly<{ name: string; value: number | null }>

const LOSSES = [
  ['declared', 'cache lost for a reason given'],
  ['expired', 'cache lost as expired'],
  ['upstream', 'cache lost to the upstream'],
  ['unexplained', 'cache lost for no reason given'],
] as const

/**
 * What the first request of a forked session read, and what the call it continues had left it to read: by the
 * account of that request, what it read and all it lost. Null when no forked session has a measured request.
 */
export function forkOf(
  requests: readonly JourneyRequest[],
): Readonly<{ read: number; left: number }> | null {
  const [first] = requests
    .filter(request => request.chain === 'child' && request.at !== null)
    .toSorted((a, b) => Date.parse(a.at ?? '') - Date.parse(b.at ?? ''))
  if (first === undefined || first.lost === null) return null
  const lost = LOSSES.reduce((sum, [cause]) => sum + (first.lost?.[cause] ?? 0), 0)
  return { read: first.read, left: first.read + lost }
}

/** Read over read and lost, of the requests of one chain: what a session forked by the model's own choice does not move. */
function efficiencyOf(
  measured: readonly (JourneyRequest & { lost: Lost })[],
  chain: JourneyRequest['chain'],
): number | null {
  const own = measured.filter(request => request.chain === chain)
  const read = own.reduce((sum, request) => sum + request.read, 0)
  const lost = own.reduce(
    (sum, request) => sum + LOSSES.reduce((all, [cause]) => all + request.lost[cause], 0),
    0,
  )
  return read + lost === 0 ? null : read / (read + lost)
}

/** The readings of a journey, in the names the offline suite gives them. */
export function readingsOf(walked: Walked): readonly Reading[] {
  // A keep-alive is no request of the consumer's: it is counted on its own and enters neither ratio.
  const measured = walked.requests.flatMap(request =>
    request.lost === null || request.keepAlive === true ? [] : [{ ...request, lost: request.lost }],
  )
  const sum = (of: (request: (typeof measured)[number]) => number): number =>
    measured.reduce((total, request) => total + of(request), 0)
  const read = sum(request => request.read)
  const lost = LOSSES.map(([cause, name]) => ({ name, value: sum(request => request.lost[cause]) }))
  const all = lost.reduce((total, each) => total + each.value, 0)
  const fork = forkOf(walked.requests)
  const kept = walked.requests.filter(request => request.keepAlive === true)
  const keptCost = kept.reduce((all, each) => all + (each.costUsd ?? 0), 0)
  return [
    { name: 'hit efficiency', value: read + all === 0 ? null : read / (read + all) },
    { name: 'hit efficiency, the session itself', value: efficiencyOf(measured, 'main') },
    { name: 'cache read', value: read },
    ...lost,
    { name: 'cache written', value: sum(request => request.written) },
    { name: 'requests', value: walked.requests.length - kept.length },
    {
      name: 'requests with no measured account',
      value: walked.requests.length - kept.length - measured.length,
    },
    { name: 'read by the first request of the forked session', value: fork?.read ?? null },
    { name: 'left to it by the call it continues', value: fork?.left ?? null },
    { name: 'keep-alives sent', value: kept.length },
    { name: 'keep-alives, cache read', value: kept.reduce((all, each) => all + each.read, 0) },
    { name: 'keep-alives, cost USD, those with an account', value: keptCost },
    {
      // Each is an account that was lost: a keep-alive is always ended, given up ones too.
      name: 'keep-alives still pending',
      value: kept.filter(each => each.outcome === 'pending').length,
    },
    {
      name: 'keep-alives that ended with no cost',
      value: kept.filter(each => each.outcome !== 'pending' && each.costUsd === null).length,
    },
    { name: 'calls of a refused command', value: walked.refused.length },
    {
      name: 'commands refused more than once in one session',
      value: repeatedOf(walked.refused).length,
    },
    { name: 'cost reported by the upstream, USD', value: walked.spentUsd },
  ]
}

const shown = (value: number | null): string =>
  value === null ? 'unknown' : Number.isInteger(value) ? String(value) : value.toFixed(4)

function outcomeLine(walked: Walked, budgetUsd: number): string {
  const spent = `${shown(walked.spentUsd)} of ${String(budgetUsd)} USD`
  if (walked.outcome === 'walked') return `walked to a compaction and a fork; spent ${spent}`
  if (walked.outcome === 'not-reached')
    return `not reached: ${walked.missing.join(' and ')}, after ${String(walked.turns)} turns; spent ${spent}. A report short of a scenario is none: no readings are given.`
  if (walked.spentUsd !== null)
    return `stopped at the budget after ${String(walked.turns)} turns: spent ${spent}, and the dearest turn so far would pass it. No readings are given.`
  const without = walked.requests.flatMap((request, at) =>
    request.costUsd === null
      ? [
          `#${String(at + 1)} ${request.chain}/${request.purpose}${request.keepAlive === true ? ' (keep-alive)' : ''}`,
        ]
      : [],
  )
  return `stopped after ${String(walked.turns)} turns: ${String(without.length)} of ${String(walked.requests.length)} requests reported no cost (${without.join(', ')}), so what was spent is not known. No readings are given.`
}

function refusedLines(refused: readonly Refused[]): readonly string[] {
  const repeated = repeatedOf(refused)
  const head = [
    '## Refused commands',
    '',
    `- The agent called a command that was refused where it called it ${String(refused.length)} times.`,
  ]
  if (repeated.length === 0)
    return [...head, '- No command was refused more than once in one session.', '']
  return [
    ...head,
    '- Refused more than once in one session:',
    '',
    '| session | chain | tool | command | times refused |',
    '| --- | --- | --- | --- | --- |',
    ...repeated.map(
      each =>
        `| ${each.session} | ${each.chain} | ${each.tool} | ${each.command ?? '(the tool)'} | ${String(each.times)} |`,
    ),
    '',
  ]
}

/** The report of a journey: its outcome, and when it walked all of it, every request, the refused calls and the readings. */
export function journeyReport(
  walked: Walked,
  facts: Readonly<{ commit: string; model: string; budgetUsd: number }>,
): string {
  const head = [
    `# The real journey of the cache: ${walked.outcome}`,
    '',
    `- ${outcomeLine(walked, facts.budgetUsd)}`,
    `- Commit \`${facts.commit}\`, model \`${facts.model}\`, a real upstream: the traffic of others on the key moves what is read.`,
    '',
  ]
  if (walked.outcome !== 'walked') return head.join('\n')
  const rows = walked.requests.map((request, index) =>
    [
      String(index + 1),
      request.chain,
      request.purpose,
      String(request.input),
      String(request.read),
      String(request.written),
      ...LOSSES.map(([cause]) =>
        request.lost === null ? 'unmeasured' : String(request.lost[cause]),
      ),
      shown(request.costUsd),
    ].join(' | '),
  )
  return [
    ...head,
    '## Requests',
    '',
    `| # | chain | purpose | input | cache read | cache written | ${LOSSES.map(([, name]) => name.replace('cache ', '')).join(' | ')} | cost USD |`,
    `| ${Array.from({ length: 11 }, () => '---').join(' | ')} |`,
    ...rows.map(row => `| ${row} |`),
    '',
    ...refusedLines(walked.refused),
    '## Readings',
    '',
    '| reading | value |',
    '| --- | --- |',
    ...readingsOf(walked).map(reading => `| ${reading.name} | ${shown(reading.value)} |`),
    '',
  ].join('\n')
}
