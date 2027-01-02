// @module-tag slow
// The real server process on one state directory: what a restart does to a registered tenant before anyone asks.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import {
  bodyOf,
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  startServer,
  writeOperator,
  type Scratch,
  type ServerHandle,
} from '../../r9/support.ts'
import { sqliteFiles, unsettledExecutions } from '../../support/release-tree.ts'

let scratch: Scratch | undefined
let server: ServerHandle | undefined
afterEach(async () => {
  await server?.kill().catch(() => {})
  scratch?.remove()
})

type Scope = Readonly<{
  epoch: string
  state: string
  leases: number
  registrations: number
  members: number
}>

/** The governance scopes on disk: the epoch each is in, its state, its active leases, and the operations that registered them. */
function governanceScopes(storageRoot: string): readonly Scope[] {
  const scopes: Scope[] = []
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 100 })
    try {
      let held: unknown
      try {
        held = db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'gc_scope'")
          .get()
      } catch (error) {
        if ((error as { errcode?: unknown }).errcode === 5) continue
        throw error
      }
      if (held === undefined) continue
      for (const row of db.prepare('SELECT scope_key, current_epoch, state FROM gc_scope').all()) {
        const leases = db
          .prepare(
            "SELECT COUNT(*) AS n FROM gc_contribution WHERE scope_key = ? AND epoch = ? AND state = 'active'",
          )
          .get(String(row['scope_key']), String(row['current_epoch']))
        // A lease names the operation that registered it; records of ended operations are deleted.
        const registrations = db
          .prepare(
            "SELECT COUNT(DISTINCT registration_operation_id) AS n FROM gc_contribution WHERE scope_key = ? AND epoch = ? AND state = 'active'",
          )
          .get(String(row['scope_key']), String(row['current_epoch']))
        // Members exist once the collection of the epoch is adopted, the last step of an opening.
        const members = db
          .prepare('SELECT COUNT(*) AS n FROM gc_member WHERE scope_key = ? AND epoch = ?')
          .get(String(row['scope_key']), String(row['current_epoch']))
        scopes.push({
          epoch: String(row['current_epoch']),
          state: String(row['state']),
          leases: Number(leases?.['n'] ?? 0),
          registrations: Number(registrations?.['n'] ?? 0),
          members: Number(members?.['n'] ?? 0),
        })
      }
    } finally {
      db.close()
    }
  }
  return scopes
}

/** One deployment on a scratch state directory: the server, the person's CLI, and the open scopes on disk. */
async function deployed() {
  const made = (scratch = newScratch('governance-open-'))
  const port = await freePort()
  const operatorPath = join(made.base, 'operator.json')
  writeOperator(operatorPath, operatorLayer({ storageRoot: made.storageRoot, port }))
  const home = join(made.base, 'omne-home')
  mkdirSync(home)
  const omne = async (...args: string[]) => {
    const run = await runOmne({
      args,
      home,
      server: `http://127.0.0.1:${String(port)}`,
      cwd: made.base,
      credential: 'governance-pw-1',
    })
    if (run.status !== 0) throw new Error(`omne ${args.join(' ')}: ${run.stdout}${run.stderr}`)
    return run
  }
  const start = async () =>
    (server = await startServer({ stateRoot: made.stateRoot, operatorPath, port }))
  const open = () => governanceScopes(made.storageRoot).filter(scope => scope.state === 'open')
  return { made, omne, start, open }
}

it(
  'opens the governance of a tenant registered while the server runs, before anything asks for it',
  { timeout: 120_000 },
  async () => {
    const { omne, start, open } = await deployed()
    await start()
    await omne('register', '--login-identifier', 'governed')
    await omne('login', '--login-identifier', 'governed')
    // Creating the session registers the tenant; no input follows, so no run asks for the governance.
    await omne('create-session', '--definition', 'coding')
    await expect
      .poll(() => open().filter(scope => scope.members > 0), { timeout: 60_000 })
      .toHaveLength(1)
    // The tenant holds no gated capability, so the release tools are the only registrar.
    expect(open().map(scope => scope.registrations)).toEqual([1])
  },
)

it(
  'opens the governance of a tenant registered before the start in a new epoch, with every lease it had, before anyone asks',
  { timeout: 240_000 },
  async () => {
    const { made, omne, start, open } = await deployed()
    await start()
    await omne('register', '--login-identifier', 'governed')
    await omne('login', '--login-identifier', 'governed')
    const session = String(
      bodyOf(await omne('create-session', '--definition', 'coding'))['session'],
    )
    // No model answers here: the input starts a run, and the run needs the governance of the tenant.
    await omne('send-input', '--session', session, '--text', 'open the governance')
    await expect
      .poll(() => open().filter(scope => scope.members > 0), { timeout: 60_000 })
      .toHaveLength(1)
    const [first] = open()
    if (first === undefined) throw new Error('the scope left while it was read')
    // The run ends before the stop: a run still open would ask for the governance again after the restart.
    await expect
      .poll(async () => (await omne('read-history', '--session', session)).stdout, {
        timeout: 60_000,
      })
      .toMatch(/run\.terminal/)

    const ended = await server?.stop()
    const report = server?.records().findLast(record => record['kind'] === 'shutdown-result')
    expect(ended?.code, JSON.stringify(report)).toBe(0)
    expect(unsettledExecutions(made.storageRoot)).toBe(0)
    expect(open()).toEqual([])

    await start()
    // Nobody calls the server now: the tenant was registered before this start.
    await expect
      .poll(() => open().filter(scope => scope.members > 0), { timeout: 60_000 })
      .toHaveLength(1)
    expect(open().map(scope => scope.leases)).toEqual([first.leases])
    expect(open()[0]?.epoch).not.toBe(first.epoch)
    expect(open().map(scope => scope.registrations)).toEqual([1])
  },
)
