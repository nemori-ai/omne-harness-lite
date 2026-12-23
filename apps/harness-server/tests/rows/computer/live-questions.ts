// The fixed questions about real applications, asked of a real model: it costs money and shows windows on this screen,
// so no test layer runs it. The applications are open with the files of the questions before it starts.
//   OPENROUTER_API_KEY=<key> OMNE_TESTBED_SCREEN=1 node tests/rows/computer/live-questions.ts <directory> <dollars> <model> [question]...
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { countKeys, judgeSeat } from '@omne-harness/computer-testbed'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { keyUsage, startServer, until } from '../../live-matrix/server.ts'
import { createProtocolDriver, type ProtocolDriver } from '../../support/matrix/protocol-driver.ts'
import { textsOf } from '../../support/texts.ts'

const computer = join(import.meta.dirname, '../../../../../packages/computer')
const HELPER = join(computer, 'computer-helper/out/trial/OMNE Trial Helper.app')
type Question = Readonly<{ id: string; ask: string; answer: string | readonly string[] | null }>

const [directory, dollars, model, ...only] = process.argv.slice(2)
const key = process.env['OPENROUTER_API_KEY']
const budget = Number(dollars)
if (
  !MAY_USE_THE_SCREEN ||
  key === undefined ||
  directory === undefined ||
  !(budget > 0) ||
  model === undefined
)
  throw new Error('needs the screen, a key, a directory, how many dollars it may spend and a model')
const out = resolve(directory)
mkdirSync(out, { recursive: true })
const bank = readFileSync(join(computer, 'computer-testbed/tasks/questions.json'), 'utf8')
const questions = (JSON.parse(bank) as Question[]).filter(
  ({ id }) => only.length === 0 || only.includes(id),
)

const spent = async () => {
  const usage = await keyUsage(key)
  if (usage === null) throw new Error('what was spent cannot be read')
  return usage
}

/** What the agent says, and by which calls it came to it, while the person types in a window of their own. */
async function asked(driver: ProtocolDriver, { id, ask, answer }: Question) {
  const stage = new Stage()
  try {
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
    writeFileSync(join(out, `${id}.json`), JSON.stringify(entries, null, 2))
    const said = entries.findLast(({ kind }) => kind === 'message.assistant')
    const words = textsOf(said?.payload).join('\n')
    const wanted = answer === null ? null : [answer].flat()
    const plain = words.replace(/(?<=\d)[,\s](?=\d{3})/gu, '')
    return {
      id,
      words,
      right: wanted?.every(each => plain.includes(each)) ?? 'read it',
      seat: { awake, disturbances, keys: countKeys(typed, window.lines()) },
    }
  } finally {
    await stage.close()
  }
}

const before = await spent()
const server = await startServer(key, out, { settings: { computerHelper: HELPER } })
const found: unknown[] = []
try {
  const driver = createProtocolDriver(server.origin)
  await until('a registration', driver.register, outcome => outcome === 'succeeded')
  await until(
    'the model to be on',
    () => driver.enableModels([model]),
    outcome => outcome === 'succeeded',
  )
  for (const question of questions) {
    if ((await spent()) - before > budget * 0.8) throw new Error('the money is nearly spent')
    const one = await asked(driver, question).catch((error: unknown) => ({
      id: question.id,
      failed: String(error),
    }))
    found.push(one)
    console.log(JSON.stringify(one))
  }
  driver.close()
} finally {
  await server.stop()
  const report = { model, spent: (await spent()) - before, found }
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`spent ${String(report.spent)}`)
}
