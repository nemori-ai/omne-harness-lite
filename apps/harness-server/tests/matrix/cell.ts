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
  /** Waits for what is bound to come. The budget of the cell is the only bound: once it is spent, the wait throws. */
  waitFor<T>(what: string, read: () => T | Promise<T>, done: (value: T) => boolean): Promise<T>
  waitLog(
    session: string,
    what: string,
    satisfied: (log: SessionLog) => boolean,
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

/** What one cell may take, whatever it waits for. */
export const CELL_BUDGET_MS = 420_000

export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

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
  await tools.waitFor(
    'the first content of the call on its record',
    () => client.modelDispatches(session),
    ([call]) => call?.[0]?.firstContent === 'observed',
  )
}

/** Agent SPEC「一次主模型调用怎样收场」: a reply that broke off after its first content is not sent again; the Run goes on in a new call that is told what is left of it. */
export async function wentOnInANewCall(
  tools: CellTools,
  client: ProtocolDriver,
  session: string,
  told: Readonly<{ cause: string; kept: readonly string[]; reminder: RegExp; reply: string }>,
): Promise<void> {
  const log = await tools.waitLog(session, 'the Run to go on and end', settled)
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

export async function waitArrivals(tools: CellTools, count: number, what: string): Promise<void> {
  await tools.waitFor(
    what,
    () => tools.stub.arrivals().length,
    arrived => arrived >= count,
  )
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
  const waiting = new Set<string>()
  let over = false
  const waitFor: CellTools['waitFor'] = async (what, read, done) => {
    waiting.add(what)
    try {
      for (;;) {
        if (over) throw new Error(`the cell was over while it waited for: ${what}`)
        const value = await read()
        if (done(value)) return value
        await sleep(100)
      }
    } finally {
      waiting.delete(what)
    }
  }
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
      waitFor,
      waitLog: (session, what, satisfied) =>
        waitFor(
          what,
          () => readSessionLog(current.domainsDir, session),
          log => log !== null && satisfied(log),
        ),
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
    if (ran === 'budget') {
      const spent = `${String(budgetMs)} ms, waiting for: ${[...waiting].join('; ') || 'nothing named'}`
      notes.push(`timeout after ${spent}`)
      checks.push({ name: 'cell finished within its budget', ok: false, detail: spent })
    }
  } catch (error: unknown) {
    checks.push({
      name: 'cell ran to the end',
      ok: false,
      detail: String(error instanceof Error ? error.message : error).slice(0, 500),
    })
  } finally {
    over = true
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
const IDLE_WINDOWS = 3

type IdleWindow = Readonly<{ cpu: number; records: number; touched: number; statements: string[] }>

async function idleWindow(tools: CellTools): Promise<IdleWindow> {
  const mark = tools.env.mark()
  let cpu = Number.NaN
  const statements = await tools.env.storageStatements(async () => {
    cpu = await tools.env.cpuPercent(IDLE_SECONDS)
  })
  return {
    cpu,
    records: tools.env.records().length - mark,
    touched: new Set(statements.map(({ at }) => Math.floor(at / 1000))).size,
    statements: [...new Set(statements.map(({ sql }) => sql))],
  }
}

/** At most a few records, the storage touched in at most three of the seconds, and no more than 3% of the processor. */
const isIdle = ({ cpu, records, touched }: IdleWindow) => records <= 5 && touched <= 3 && cpu <= 3

/** A slow machine still ends the last pieces of a turn in the first window, and what else runs there may put one over a line. A server that spins, or asks its storage every second, is over it in every window. */
export async function idleHealth(tools: CellTools): Promise<void> {
  await tools.sleep(3000)
  const mark = tools.env.mark()
  const windows: IdleWindow[] = [await idleWindow(tools)]
  while (!windows.some(isIdle) && windows.length < IDLE_WINDOWS)
    windows.push(await idleWindow(tools))
  const warnings = tools.env.warnings(mark)
  const counts = new Map<string, number>()
  for (const line of warnings) counts.set(line, (counts.get(line) ?? 0) + 1)
  const repeated = [...counts.entries()].filter(([, count]) => count >= 3)
  const said = windows
    .map(
      ({ cpu, records, touched }) =>
        `cpu ${cpu.toFixed(1)}%, ${String(records)} records, storage touched in ${String(touched)} seconds`,
    )
    .join('; ')
  tools.note(`idle ${String(IDLE_SECONDS)} s: ${said}; ${String(warnings.length)} warnings`)
  tools.check(
    'o7 the idle server does no work and does not spin in one of the idle windows',
    windows.some(isIdle),
    `${said}; ${(windows.at(-1)?.statements ?? []).join(' | ').slice(0, 300)}`,
  )
  tools.check(
    'o7 no warning repeats in the idle window',
    repeated.length === 0,
    repeated
      .map(([line, count]) => `${String(count)}x ${line}`)
      .join(' | ')
      .slice(0, 300),
  )
}
