import { createEnvironment, type Environment } from '../support/matrix/environment.ts'
import {
  createProtocolDriver,
  type Account,
  type HistoryEntry,
  type ProtocolDriver,
} from '../support/matrix/protocol-driver.ts'
import { startProviderStub, type ProviderStub } from '../support/matrix/provider-stub.ts'
import { blocksText, readSessionLog, type SessionLog } from '../support/matrix/session-log.ts'

export type Block = 'K' | 'H' | 'R' | 'G' | 'Q' | 'X' | 'D'
export type Layer = 'protocol' | 'page'
export type Verdict = 'pass' | 'fail' | 'untestable'

export type Check = Readonly<{ name: string; ok: boolean; detail: string }>

export type CellTools = Readonly<{
  env: Environment
  stub: ProviderStub
  driver(account?: Account): ProtocolDriver
  log(session: string): SessionLog | null
  waitLog(
    session: string,
    what: string,
    satisfied: (log: SessionLog) => boolean,
    timeoutMs: number,
  ): Promise<SessionLog | null>
  check(name: string, ok: boolean, detail?: string): void
  note(text: string): void
  sleep(ms: number): Promise<void>
}>

export type ProtocolCell = Readonly<{
  id: string
  block: Block
  layer: 'protocol'
  leavesNoUnits?: true
  run(tools: CellTools): Promise<void>
}>

export type PageCell = Readonly<{ id: string; block: Block; layer: 'page'; probe: string }>

export type UntestableCell = Readonly<{
  id: string
  block: Block
  layer: 'protocol'
  untestable: string
}>

export type Cell = ProtocolCell | PageCell | UntestableCell

export type CellOutcome = Readonly<{
  id: string
  block: Block
  layer: Layer
  actual: Verdict | 'not-run'
  checks: readonly Check[]
  notes: readonly string[]
  tookMs: number
  stoppedUnits: readonly string[]
}>

export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export const TURN_MS = 60_000

type JsonTree =
  | { kind: 'object'; entries: { key: string; value: JsonTree }[] }
  | { kind: 'array'; items: JsonTree[] }
  | { kind: 'string' | 'number' | 'boolean' | 'null'; value?: unknown }

export function plain(tree: unknown): unknown {
  const node = tree as JsonTree
  if (node === null || typeof node !== 'object' || !('kind' in node)) return tree
  if (node.kind === 'object')
    return Object.fromEntries(node.entries.map(entry => [entry.key, plain(entry.value)]))
  if (node.kind === 'array') return node.items.map(plain)
  if (node.kind === 'null') return null
  return node.value
}

export function messageText(entry: HistoryEntry): string {
  const payload = plain(entry.payload)
  if (payload === null || typeof payload !== 'object') return ''
  return blocksText(payload as Record<string, unknown>)
}

export function sameHistory(
  log: SessionLog,
  entries: readonly HistoryEntry[],
): { ok: boolean; detail: string } {
  const messageKinds = new Set(['message.user', 'message.assistant', 'message.tool'])
  const fromLog = log.entries
    .filter(entry => messageKinds.has(entry.kind))
    .map(entry => `${entry.kind}:${blocksText(entry.body)}`)
  const fromProtocol = entries
    .filter(entry => messageKinds.has(entry.kind))
    .map(entry => `${entry.kind}:${messageText(entry)}`)
  const ok = JSON.stringify(fromLog) === JSON.stringify(fromProtocol)
  return {
    ok,
    detail: ok
      ? `${String(fromLog.length)} messages`
      : `log ${JSON.stringify(fromLog).slice(0, 300)} protocol ${JSON.stringify(fromProtocol).slice(0, 300)}`,
  }
}

export function shellCommand(script: string) {
  return { command: 'execute', intent: 'test call', params: { script } }
}

export async function signedIn(tools: CellTools): Promise<ProtocolDriver> {
  const made = tools.driver()
  const outcome = await made.register()
  if (outcome !== 'succeeded') throw new Error(`register answered ${outcome}`)
  return made
}

export type Bystander = Readonly<{ session: string; entries: number }>

export async function bystander(tools: CellTools, client: ProtocolDriver): Promise<Bystander> {
  tools.stub.push({ kind: 'reply', text: 'bystander-reply' })
  const session = await client.createSession()
  await client.send(session, 'bystander')
  const log = await tools.waitLog(
    session,
    'bystander run terminal',
    entry => entry.terminals.length === 1,
    TURN_MS,
  )
  if (log?.terminals[0] !== 'completed')
    throw new Error(`the bystander run did not complete: ${JSON.stringify(log?.terminals)}`)
  return { session, entries: log.entries.length }
}

export function bystanderUnchanged(tools: CellTools, by: Bystander): void {
  const now = tools.log(by.session)
  tools.check(
    'o7 bystander session log unchanged',
    now?.entries.length === by.entries,
    `${String(by.entries)} -> ${String(now?.entries.length)}`,
  )
}

export function eachInputTakenOnce(tools: CellTools, log: SessionLog | null): void {
  const counts =
    log === null
      ? []
      : log.inputs.map(input => log.batches.filter(batch => batch.includes(input)).length)
  tools.check(
    'o4 every input taken exactly once',
    counts.length > 0 && counts.every(count => count === 1),
    JSON.stringify(counts),
  )
}

export function settled(log: SessionLog): boolean {
  return log.started > 0 && log.started === log.terminals.length
}

/** Waits until the first content of the only model call of the session is on its record: an interruption before that ends another way. */
export async function firstContentSeen(
  tools: CellTools,
  client: ProtocolDriver,
  session: string,
): Promise<void> {
  const until = Date.now() + TURN_MS
  let seen = false
  while (!seen && Date.now() < until) {
    const [call] = await client.modelDispatches(session)
    seen = call?.[0]?.firstContent === 'observed'
    if (!seen) await tools.sleep(100)
  }
  tools.check('the first content of the call is on its record before the interruption', seen)
}

/** Agent SPEC「一次主模型调用怎样收场」: a reply that broke off after its first content is not sent again; the Run goes on in a new call that is told what is left of it. */
export async function wentOnInANewCall(
  tools: CellTools,
  client: ProtocolDriver,
  session: string,
  told: Readonly<{ cause: string; kept: readonly string[]; reminder: RegExp; reply: string }>,
): Promise<void> {
  const log = await tools.waitLog(session, 'the Run to go on and end', settled, TURN_MS)
  tools.check(
    'o3 the run goes on after the interrupted reply and completes',
    JSON.stringify(log?.terminals) === '["completed"]',
    JSON.stringify(log?.terminals),
  )
  tools.check(
    'the history holds what was kept of the interrupted reply, then the new reply, and no more',
    JSON.stringify(log?.assistants) === JSON.stringify([...told.kept, told.reply]),
    JSON.stringify(log?.assistants.map(text => text.slice(0, 40))),
  )
  const reminders = (log?.entries ?? [])
    .filter(entry => entry.kind === 'message.system_reminder')
    .map(entry => blocksText(entry.body))
    .filter(text => told.reminder.test(text))
  tools.check(
    'the model is told once what is left of the interrupted reply',
    reminders.length === 1,
    JSON.stringify(reminders),
  )
  const calls = await client.modelDispatches(session)
  tools.check(
    'o6 the interrupted call was not sent again: two calls, one dispatch each',
    JSON.stringify(calls.map(dispatches => dispatches.length)) === '[1,1]',
    JSON.stringify(calls.map(dispatches => dispatches.length)),
  )
  const outcome = JSON.stringify(calls[0]?.[0]?.outcome ?? null)
  tools.check(
    'the diagnostics say why the interrupted call ended',
    outcome.includes(`"cause":"${told.cause}"`),
    outcome,
  )
}

export async function waitArrivals(
  tools: CellTools,
  count: number,
  what: string,
): Promise<boolean> {
  const ok = await tools.stub.waitArrivals(count, TURN_MS)
  if (!ok) tools.note(`timeout after ${String(TURN_MS)} ms waiting for: ${what}`)
  return ok
}

export async function runProtocolCell(
  cell: ProtocolCell,
  budgetMs: number,
): Promise<Omit<CellOutcome, 'tookMs'>> {
  const checks: Check[] = []
  const notes: string[] = []
  const stub = await startProviderStub()
  let env: Environment | undefined
  const drivers: ProtocolDriver[] = []
  let stoppedUnits: string[] = []
  try {
    const t0 = Date.now()
    env = await createEnvironment({ modelUrl: stub.url, certPath: stub.certPath })
    const t1 = Date.now()
    await env.start()
    notes.push(`setup ${String(t1 - t0)} ms, start ${String(Date.now() - t1)} ms`)
    const current = env
    const tools: CellTools = {
      env: current,
      stub,
      driver: account => {
        const made = createProtocolDriver(current.origin, account)
        drivers.push(made)
        return made
      },
      log: session => readSessionLog(current.domainsDir, session),
      waitLog: async (session, what, satisfied, timeoutMs) => {
        const until = Date.now() + timeoutMs
        let last: SessionLog | null = null
        for (;;) {
          last = readSessionLog(current.domainsDir, session)
          if (last !== null && satisfied(last)) return last
          if (Date.now() > until) {
            notes.push(`timeout after ${String(timeoutMs)} ms waiting for: ${what}`)
            return last
          }
          await sleep(200)
        }
      },
      check: (name, ok, detail = '') => {
        checks.push({ name, ok, detail })
      },
      note: text => {
        notes.push(text)
      },
      sleep,
    }
    let timer: NodeJS.Timeout | undefined
    const budget = new Promise<'budget'>(resolve => {
      timer = setTimeout(() => resolve('budget'), budgetMs)
    })
    const ran = await Promise.race([cell.run(tools).then(() => 'done' as const), budget])
    clearTimeout(timer)
    if (ran === 'budget')
      checks.push({
        name: 'cell finished within its budget',
        ok: false,
        detail: `${String(budgetMs)} ms`,
      })
  } catch (error: unknown) {
    checks.push({
      name: 'cell ran to the end',
      ok: false,
      detail: String(error instanceof Error ? error.message : error).slice(0, 500),
    })
  } finally {
    for (const made of drivers) made.close()
    const t2 = Date.now()
    if (env !== undefined) stoppedUnits = await env.dispose()
    notes.push(`dispose ${String(Date.now() - t2)} ms`)
    await stub.close()
  }
  if (cell.leavesNoUnits === true)
    checks.push({
      name: 'no command unit is left when the cell ends',
      ok: stoppedUnits.length === 0,
      detail: stoppedUnits.join(','),
    })
  return {
    id: cell.id,
    block: cell.block,
    layer: 'protocol',
    actual: checks.length > 0 && checks.every(check => check.ok) ? 'pass' : 'fail',
    checks,
    notes,
    stoppedUnits,
  }
}

const IDLE_SECONDS = 10

export async function idleHealth(tools: CellTools): Promise<void> {
  await tools.sleep(3000)
  const mark = tools.env.mark()
  const cpu = await tools.env.cpuPercent(IDLE_SECONDS)
  const records = tools.env.records().slice(mark)
  const warnings = tools.env.warnings(mark)
  const counts = new Map<string, number>()
  for (const line of warnings) counts.set(line, (counts.get(line) ?? 0) + 1)
  const repeated = [...counts.entries()].filter(([, count]) => count >= 3)
  tools.note(
    `idle ${String(IDLE_SECONDS)} s: cpu ${cpu.toFixed(1)}%, ${String(records.length)} records, ${String(warnings.length)} warnings`,
  )
  tools.check(
    'o7 the idle server does no work (at most a few records in the idle window)',
    records.length <= 5,
    `${String(records.length)} records`,
  )
  tools.check('o7 the idle server does not spin (cpu at most 3%)', cpu <= 3, `${cpu.toFixed(1)}%`)
  tools.check(
    'o7 no warning repeats in the idle window',
    repeated.length === 0,
    repeated
      .map(([line, count]) => `${String(count)}x ${line}`)
      .join(' | ')
      .slice(0, 300),
  )
}
