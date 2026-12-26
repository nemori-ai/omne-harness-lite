// @module-tag slow
// Kills production server processes while they bring the work of a copy into its source, and starts them again on the same state.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { expect, it, onTestFinished } from 'vitest'
import { startModelGateway } from '../../fixtures/model-gateway.ts'
import { setSessionMode } from '../../lab/placement-gaps/a-support.ts'
import {
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  savedTenant,
  startServer,
  writeOperator,
  type ServerHandle,
} from '../../r9/support.ts'
import { agents, command, plan, plannedModel } from '../../support/planned-model.ts'
import { savedClients } from '../../support/protocol-clients.ts'
import { EVERY_TOOL, history, pollUntil, sqliteFiles, textsOf } from '../../support/release-tree.ts'
import { newBase, report, shopIn } from './lines.ts'

const FILES = 400
const NAMES = Array.from({ length: FILES }, (_, index) => `gen/${String(index)}.txt`)
const LINES = 400
const textOf = (word: string) => `${word}\n`.repeat(LINES)
const CHANGES_ALL = `for i in $(seq 0 ${String(FILES - 1)}); do sed -i.b s/old/new/ gen/$i.txt && rm gen/$i.txt.b; done`

const HAS_COPIES = "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ws_copies'"
const read = <T>(file: string, reading: (db: DatabaseSync) => T): T => {
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
  try {
    return reading(db)
  } finally {
    db.close()
  }
}
const isWorkspaces = (file: string) => read(file, db => db.prepare(HAS_COPIES).get() !== undefined)

/** One copy that changes many files, on servers that are processes of their own. */
async function atWork() {
  const scratch = newScratch('copies-killed-')
  const gateway = await startModelGateway(plannedModel)
  const base = newBase()
  const root = shopIn(base, Object.fromEntries(NAMES.map(name => [name, textOf('old')])))
  const home = join(scratch.base, 'home')
  const port = await freePort()
  const operatorPath = join(scratch.base, 'operator.json')
  const { storageRoot, stateRoot } = scratch
  const layer = operatorLayer({ storageRoot, port, modelRoute: gateway.url }) as {
    ops: { id: string; config?: Record<string, unknown> }[]
  }
  for (const op of layer.ops)
    if (op.id === 'session-access')
      op.config = { ...op.config, historyKinds: ['run.terminal', 'message.system_reminder'] }
  writeOperator(operatorPath, layer)
  let server: ServerHandle | undefined
  onTestFinished(async () => {
    await server?.kill()
    await gateway.close()
    scratch.remove()
  })
  const start = async () => {
    server = await startServer({
      stateRoot,
      operatorPath,
      port,
      extraCaPath: gateway.certPath,
      readinessTimeoutMs: 100_000,
    })
  }
  const cli = async (args: readonly string[], credential?: string) => {
    const answer = await runOmne({
      args: [...args],
      home,
      server: `http://127.0.0.1:${String(port)}`,
      cwd: scratch.base,
      ...(credential === undefined ? {} : { credential }),
    })
    expect(answer.status, answer.stderr + answer.stdout).toBe(0)
    return (JSON.parse(answer.stdout) as { body: Record<string, string> }).body
  }
  await start()
  const facts = sqliteFiles(storageRoot).find(isWorkspaces)
  if (facts === undefined) throw new Error('no file has the copies')
  for (const verb of ['register', 'login'])
    await cli([verb, '--login-identifier', 'copies'], 'copies-test-credential')
  const shop = await cli(['workspace', 'register', root])
  const at = ['--workspace', shop['workspace']!, '--instance', shop['instance']!]
  const session = (await cli(['create-session', ...EVERY_TOOL, ...at]))['session']!
  const clients = () => savedClients(port, home)
  await setSessionMode(
    { clients, tenant: savedTenant(home) } as never,
    session,
    'bypass-permissions',
  )
  const work = plan(
    [command('Shell', 'execute', { script: CHANGES_ALL }, 'change every file')],
    [report('every file is new')],
  )
  const asked = { mode: 'delegate', agent: 'general-purpose', name: 'all', isolated: true }
  const text = plan([agents('dispatch', { ...asked, instruction: work })])
  await cli(['send-input', '--session', session, '--text', text])

  const whole = [textOf('old'), textOf('new')]
  const inSource = () => {
    const texts = NAMES.map(name => readFileSync(join(root, name), 'utf8'))
    return {
      isNew: texts.filter(each => each === whole[1]).length,
      isBroken: texts.filter(each => !whole.includes(each)).length,
    }
  }
  return {
    inSource,
    leftInSource: () => readdirSync(join(root, 'gen')).length,
    rows: (statement: string) => read(facts, db => db.prepare(statement).all()),
    kill: () => server!.kill(),
    start,
    server: () => server!,
    outcome: () =>
      pollUntil(
        'the report of the copy',
        async () =>
          (await history(port, home, session))
            .flatMap(entry => textsOf(entry.payload))
            .filter(each => each.includes('Its changes are in the source.')),
        found => found.length > 0,
      ),
  }
}

async function until(what: string, isSo: () => boolean): Promise<void> {
  const deadline = Date.now() + 240_000
  while (!isSo()) {
    if (Date.now() > deadline) throw new Error(`${what} did not come`)
    await sleep(2)
  }
}

it(
  'a server killed while the files of a copy go into the source writes the rest when it is back, and the report is told once all are in',
  { timeout: 480_000 },
  async () => {
    const at = await atWork()
    await until('the first file in the source', () => at.inSource().isNew > 0)
    await at.kill()
    const between = at.inSource()
    expect(between.isNew).toBeGreaterThan(0)
    expect(between.isNew).toBeLessThan(FILES)
    expect(between.isBroken).toBe(0)
    expect(at.rows('SELECT landing FROM ws_landings')).toEqual([])
    await at.start()
    await until('every file in the source', () => at.inSource().isNew === FILES)
    await at.outcome()
    expect(at.leftInSource()).toBe(FILES)
    expect(at.rows('SELECT landing FROM ws_landings')).toHaveLength(1)
  },
)

it(
  'a server killed after the agent said it is done and before anything of it is on record lands the copy when it is back',
  { timeout: 480_000 },
  async () => {
    const at = await atWork()
    const isLanding = `SELECT copy FROM ws_copies WHERE state LIKE '%"kind":"landing"%'`
    await until('the landing asked for', () => at.rows(isLanding).length > 0)
    await at.kill()
    expect(at.rows('SELECT source FROM ws_landing_works')).toEqual([])
    expect(at.inSource()).toEqual({ isNew: 0, isBroken: 0 })
    await at.start()
    await at.outcome()
    expect(at.inSource()).toEqual({ isNew: FILES, isBroken: 0 })
    expect(at.rows('SELECT landing FROM ws_landings')).toHaveLength(1)
  },
)
