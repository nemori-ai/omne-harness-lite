// The fixed questions about real applications, asked of a real model: it costs money and shows windows on this screen,
// so no test layer runs it. OMNE_PROPS is a program: `open <question>` puts the application of a question on the
// screen, with its file, and `close <question>` takes away what that opened.
//   OPENROUTER_API_KEY=<key> OMNE_TESTBED_SCREEN=1 OMNE_PROPS=<program> node tests/rows/computer/live-questions.ts <directory> <dollars> <model> [question]...
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { countKeys, judgeSeat } from '@omne-harness/computer-testbed'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { costOf } from '../../live-matrix/cache-cells.ts'
import { startServer, until } from '../../live-matrix/server.ts'
import { createProtocolDriver, type ProtocolDriver } from '../../support/matrix/protocol-driver.ts'
import { plainOf } from '../../support/protocol-clients.ts'
import { textsOf } from '../../support/texts.ts'

const computer = join(import.meta.dirname, '../../../../../packages/computer')
const HELPER = join(computer, 'computer-helper/dist/trial/OMNE Trial Helper.app')
type Question = Readonly<{ id: string; ask: string; answer: string | readonly string[] | null }>

const [directory, dollars, model, ...only] = process.argv.slice(2)
const key = process.env['OPENROUTER_API_KEY']
const props = process.env['OMNE_PROPS']
const budget = Number(dollars)
if (
  !MAY_USE_THE_SCREEN ||
  key === undefined ||
  directory === undefined ||
  !(budget > 0) ||
  model === undefined ||
  props === undefined
)
  throw new Error(
    'needs the screen, a key, a directory, how many dollars it may spend, a model and the props',
  )
const out = resolve(directory)
mkdirSync(out, { recursive: true })
const bank = readFileSync(join(computer, 'computer-testbed/tasks/questions.json'), 'utf8')
const questions = (JSON.parse(bank) as Question[]).filter(
  ({ id }) => only.length === 0 || only.includes(id),
)

const instant = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/u, 'Z')
const began = instant(Date.now() - 1_000)
/** By the accounts of this server: others spend with the same key. */
const costs = async (driver: ProtocolDriver, session: string) => {
  const read = () => driver.usageRecords(session, { from: began, to: instant(Date.now() + 1_000) })
  const known = await until(
    'what the answer cost',
    read,
    ({ entries }) => entries.length > 0 && costOf(entries) !== null,
    60_000,
  )
  return costOf(known.entries)!
}

/** Somebody may be at this machine: their hands have rested for a while before a window takes the keyboard. */
const handsRest = async () => {
  const idle = () => {
    const told = execFileSync('ioreg', ['-c', 'IOHIDSystem', '-r', '-d', '1'], { encoding: 'utf8' })
    return Number(/"HIDIdleTime" = (\d+)/u.exec(told)?.[1] ?? 0) / 1e9
  }
  while (idle() < 20) await sleep(1_000)
}

/** What the agent says, and by which calls it came to it, while the person types in a window of their own. */
async function asked(driver: ProtocolDriver, { id, ask, answer }: Question) {
  await handsRest()
  const stage = new Stage()
  try {
    execFileSync(props!, ['open', id], { stdio: 'inherit' })
    const { pid, window } = await stage.person()
    const witness = stage.hand('witness', { seconds: 280 })
    const from = (await witness.first('keyboard')).t
    const typing = stage.hand('person', { person: pid, keys: 150 })
    const session = await driver.createSession()
    if ((await driver.selectModel(session, model!)) !== 'succeeded')
      throw new Error('no such model')
    const sent = await driver.send(session, ask)
    if (sent !== 'succeeded') throw new Error(`send-input answered ${sent}`)
    const { entries } = await until(
      `the answer to ${id}`,
      () => driver.readHistory(session),
      read => read.entries.some(entry => entry.kind === 'run.terminal'),
    )
    const kept = entries.map(({ kind, payload }) => ({ kind, payload: plainOf(payload) }))
    writeFileSync(join(out, `${id}.json`), JSON.stringify(kept, null, 2))
    const typed = await typing.done()
    await sleep(300)
    const lines = witness.lines()
    const { disturbances, awake } = judgeSeat({
      lines,
      window: window.lines(),
      person: pid,
      from,
      to: lines.at(-1)!.t,
    })
    const said = kept.findLast(({ kind }) => kind === 'message.assistant')
    const words = textsOf(said?.payload).join('\n')
    const wanted = answer === null ? null : [answer].flat()
    const plain = words.replace(/(?<=\d)[,\s](?=\d{3})/gu, '')
    return {
      id,
      words,
      dollars: await costs(driver, session),
      right: wanted?.every(each => plain.includes(each)) ?? 'read it',
      seat: { awake, disturbances, keys: countKeys(typed, window.lines()) },
    }
  } finally {
    await stage.close()
    execFileSync(props!, ['close', id], { stdio: 'inherit' })
  }
}

const server = await startServer(key, out, { settings: { computerHelper: HELPER } })
const found: unknown[] = []
let [spent, dearest] = [0, 0]
try {
  const driver = createProtocolDriver(server.origin)
  await until('a registration', driver.register, outcome => outcome === 'succeeded')
  await until(
    'the model to be on',
    () => driver.enableModels([model]),
    outcome => outcome === 'succeeded',
  )
  for (const question of questions) {
    if (spent + dearest > budget) throw new Error('the next answer may cost more than is left')
    const one = await asked(driver, question)
    spent += one.dollars
    dearest = Math.max(dearest, one.dollars)
    found.push(one)
    console.log(JSON.stringify(one))
  }
  driver.close()
} finally {
  await server.stop()
  const report = { model, spent, found }
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`spent ${String(spent)}`)
}
