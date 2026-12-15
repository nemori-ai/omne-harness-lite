// Runs blind tasks: each in a deployment of its own, the agent's shell inside the fence, one checker per task.
// usage: node run.mjs --set <name> --out <dir outside every source tree> --install <root> [--desktop <pinned build>]
//          [--task <id>]... [--parallel <n>] [--minutes <n>] [--workers <n|default>] [--data <folder, read unpinned>]
//          [--reference yes]   checks each checker: it fails on nothing made, passes on the task's reference
//          [--tasks <plain .jsonl>]   tasks not packed yet; --data is then the folder of their checks
// One result.json per task under <out>/<task id>/, and <out>/results.jsonl. `--one <id>` is the child of one task.
import { spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SETS, TOPIC, dataFolder, tasksOf } from './data.mjs'
import { fence } from './fence.mjs'
import { reading } from './judge.mjs'
import { usageOf } from './usage.mjs'
import * as lib from './checklib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const TREE = resolve(HERE, '../../../..')
const flags = { task: [], parallel: '2', minutes: '20', workers: '1' }
const argv = process.argv.slice(2)
for (let at = 0; at < argv.length; at += 2) {
  const name = argv[at].replace(/^--/u, '')
  if (name === 'task') flags.task.push(argv[at + 1])
  else flags[name] = argv[at + 1]
}
for (const need of flags.tasks === undefined
  ? ['set', 'out', 'install']
  : ['data', 'out', 'install'])
  if (flags[need] === undefined) {
    console.error(`run.mjs: --${need} is missing; see the head of this file`)
    process.exit(2)
  }
if (flags.tasks !== undefined && flags.reference === undefined) {
  // A real run reads a packed set, so that a held-out set cannot be run without its use being counted.
  console.error('run.mjs: --tasks is for checking checkers; give --reference yes with it')
  process.exit(2)
}
const DATA = flags.data === undefined ? dataFolder() : resolve(flags.data)
const OUT = resolve(flags.out)
const INSTALL = resolve(flags.install)
if (OUT.startsWith(`${TREE}/`)) {
  console.error('run.mjs: --out is inside a source tree; the agent would work beside the source')
  process.exit(2)
}
// --tasks: plain lines not packed yet, for whoever writes tasks; then --data is the folder their checks are in.
const lines =
  flags.tasks === undefined
    ? tasksOf(flags.set, DATA)
    : readFileSync(resolve(flags.tasks), 'utf8')
        .split('\n')
        .filter(line => line.trim() !== '')
        .map(line => JSON.parse(line))
const tasks = lines.filter(task => flags.task.length === 0 || flags.task.includes(task.id))
const HELDOUT_USES = 3

if (flags.one === undefined) await all()
else await one(tasks.find(task => task.id === flags.one))

/** The parent: one child per task, `parallel` at a time; a task whose environment failed runs once more. */
async function all() {
  mkdirSync(OUT, { recursive: true })
  if (SETS[flags.set]?.[1] === 'holdout' && flags.reference === undefined) {
    // A held-out set is looked at a fixed number of times in the whole line: each look is a row, written before it.
    const ledger = join(TOPIC, 'rounds', 'heldout-uses.tsv')
    mkdirSync(dirname(ledger), { recursive: true })
    const rows = existsSync(ledger)
      ? readFileSync(ledger, 'utf8')
          .split('\n')
          .filter(row => row.startsWith(`${flags.set}\t`))
      : []
    if (rows.length >= HELDOUT_USES) {
      console.error(
        `run.mjs: ${flags.set} was used ${String(rows.length)} times already; it is not run again`,
      )
      process.exit(2)
    }
    appendFileSync(
      ledger,
      `${flags.set}\t${String(rows.length + 1)}\t${new Date().toISOString()}\t${String(tasks.length)} tasks\t${OUT}\n`,
    )
  }
  // What a person's machine gives a server, and no more: `setup` records PATH, HOME and USER for the Shell tool.
  const env = {
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: homedir(),
    USER: userInfo().username,
    LANG: 'en_US.UTF-8',
    TMPDIR: process.env.TMPDIR ?? '/tmp',
    L_TREE: TREE,
    L_INSTALL: INSTALL,
    ...(flags.desktop === undefined ? {} : { L_DESKTOP_APP: resolve(flags.desktop) }),
  }
  const child = (task, attempt) =>
    new Promise(done => {
      const dir = join(OUT, attempt === 1 ? task.id : `${task.id}.again`)
      mkdirSync(dir, { recursive: true })
      const log = join(dir, 'run.log')
      const made = spawn(
        process.execPath,
        [fileURLToPath(import.meta.url), ...argv, '--one', task.id, '--dir', dir],
        { env, stdio: ['ignore', 'pipe', 'pipe'] },
      )
      let printed = ''
      made.stdout.on('data', chunk => (printed += chunk))
      made.stderr.on('data', chunk => (printed += chunk))
      made.on('exit', code => {
        writeFileSync(log, printed)
        const file = join(dir, 'result.json')
        done(
          existsSync(file)
            ? JSON.parse(readFileSync(file, 'utf8'))
            : {
                id: task.id,
                family: task.family,
                environment: `the run left no result (exit ${String(code)})`,
              },
        )
      })
    })
  const queue = [...tasks]
  const results = []
  const worker = async () => {
    for (let task = queue.shift(); task !== undefined; task = queue.shift()) {
      let result = await child(task, 1)
      if (result.environment !== undefined)
        result = { ...(await child(task, 2)), again: result.environment }
      results.push(result)
      writeFileSync(
        join(OUT, 'results.jsonl'),
        results.map(each => `${JSON.stringify(each)}\n`).join(''),
      )
      console.log(
        `${result.id}\t${result.environment === undefined ? (result.check.pass ? 'pass' : 'fail') : 'environment'}\t${String(result.seconds ?? '')}s\tcalls ${String(result.calls ?? '')}\treads ${String(result.audit?.reads ?? '')}`,
      )
    }
  }
  await Promise.all(Array.from({ length: Number(flags.parallel) }, worker))
  const failed = results.filter(each => each.environment !== undefined || !each.check.pass).length
  console.log(`${String(results.length - failed)}/${String(results.length)} passed`)
  process.exit(0)
}

/** How many of each may be up at once on this machine, whoever started them: a deployment takes about 2 GB. */
const PLACES = {
  deployment: Number(process.env.AUTHORING_DEPLOYMENTS ?? 8),
  desk: Number(process.env.AUTHORING_DESKS ?? 2),
}

/**
 * Waits for one of the few places of a kind, and answers how to leave it.
 * A place is a directory; one whose process is gone is taken over.
 */
async function placeFor(kind, sleep) {
  const root = join(homedir(), '.omne-probe', 'places', kind)
  mkdirSync(root, { recursive: true })
  const places = PLACES[kind]
  for (;;) {
    for (let at = 0; at < places; at += 1) {
      const place = join(root, String(at))
      const owner = join(place, 'pid')
      if (existsSync(owner)) {
        const pid = Number(readFileSync(owner, 'utf8'))
        let alive = pid > 0
        try {
          if (alive) process.kill(pid, 0)
        } catch {
          alive = false
        }
        if (alive) continue
        rmSync(place, { recursive: true, force: true })
      }
      try {
        mkdirSync(place)
      } catch {
        continue
      }
      writeFileSync(owner, String(process.pid))
      return () => rmSync(place, { recursive: true, force: true })
    }
    await sleep(3000)
  }
}

/** The child: one task from an empty deployment to its result. */
async function one(task) {
  const J = join(TREE, 'apps/harness-server/tests/journeys')
  const { deployment, sleep } = await import(join(J, 'lib.mjs'))
  const { pendingCards, reply, lastSaid } = await import(join(J, 'cards.mjs'))
  const d = deployment(flags.dir)
  const fenced = fence(d.dir, INSTALL)
  const result = { id: task.id, set: flags.set, family: task.family, workers: flags.workers }
  const keep = () => writeFileSync(join(d.dir, 'result.json'), JSON.stringify(result, null, 1))
  const approve = card =>
    (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id
  const ends = history => (history.match(/^#\d+ run\.terminal:/gmu) ?? []).length
  let cards = 0

  /** Says `words` in session `name` as the person and stays until the run ends, a question waits, or time is up. */
  async function turn(name, words, at, minutes, answers = true) {
    d.say(name, words)
    const started = Date.now()
    while (Date.now() - started < minutes * 60_000) {
      await sleep(5000)
      const pending = pendingCards(d, name)
      if (!answers && pending.length > 0) return 'asked'
      for (const card of pending) {
        const option = approve(card)
        if (option === undefined) continue
        reply(d, card, String(option), `run-${task.id}-${String(Date.now())}`)
        cards += 1
      }
      // A card with nothing to approve is a question to the person: nobody is here to answer it.
      if (pending.some(card => approve(card) === undefined)) return 'asked'
      if (ends(d.history(name)) >= at && pendingCards(d, name).length === 0) return 'ended'
    }
    return 'timeout'
  }

  const args = []
  if (flags.workers !== 'default') {
    const bundled = JSON.parse(
      readFileSync(join(INSTALL, 'server/config/serve.distribution.json'), 'utf8'),
    )
    writeFileSync(
      d.file('serve.distribution.json'),
      JSON.stringify({ ...bundled, workers: Number(flags.workers) }),
    )
    args.push('--distribution', d.file('serve.distribution.json'))
  }
  let desk
  let peer
  let slot
  const leave = await placeFor('deployment', sleep)
  const worded = words => words.replaceAll('{{peer}}', peer?.url ?? '')
  try {
    await d.up({
      setup: ['--shell', fenced.shell],
      args,
      waitMs: 300_000,
      serveEnv: {
        NODE_OPTIONS: `--import ${join(TREE, 'apps/harness-server/tests/live-matrix/capture.mjs')}`,
        LIVE_MATRIX_EXCHANGES: d.file('exchanges.jsonl'),
      },
    })
    result.head = d.read('head').trim()
    if (task.peer !== undefined) {
      // Something outside the harness the task talks to, on this machine: started for this run alone.
      const { start } = await import(join(DATA, task.peer))
      peer = await start({ dir: d.dir })
    }
    if (task.client === true) {
      const { openDesk, signIn } = await import(join(J, 'desk.mjs'))
      slot = await placeFor('desk', sleep)
      desk = await openDesk(d)
      await signIn(d, desk.page)
    }
  } catch (failure) {
    result.environment = `the deployment did not come up: ${String(failure?.message ?? failure)}`
  }
  // What a checker may use: the person's protocol calls, the page, and one more session to use the thing once.
  let asked = 0
  const ask = async (words, { minutes = 8, answers = true } = {}) => {
    const name = `check-${String((asked += 1))}`
    d.session(name)
    const stopped = await turn(name, worded(words), 1, minutes, answers)
    const history = d.history(name, { json: true })
    writeFileSync(d.file(`${name}.history.json`), history)
    return {
      stopped,
      session: name,
      cards: pendingCards(d, name),
      said: lastSaid(d, name),
      history: JSON.parse(history).body.entries,
    }
  }
  const judge = async (said, history) => {
    try {
      const { default: check } = await import(join(DATA, task.check))
      const verdict = await check({
        d,
        task,
        ask,
        sleep,
        lib,
        page: desk?.page,
        peer,
        workspace: fenced.workspace,
        said,
        history,
        // One fixed question about what the agent said last, read by the judge model: true, false or null.
        reads: question => reading(question, task, said),
      })
      return { pass: verdict.pass === true, facts: verdict.facts ?? {} }
    } catch (failure) {
      return { pass: false, error: String(failure?.stack ?? failure) }
    }
  }
  try {
    if (result.environment === undefined && flags.reference !== undefined) {
      // The checker itself is checked: it fails on what nobody made, and passes on the reference a person applied.
      if (task.seed !== undefined)
        cpSync(join(DATA, task.seed), fenced.workspace, { recursive: true })
      d.session('task')
      const empty = await judge('', [])
      const { default: apply } = await import(join(DATA, task.reference, 'apply.mjs'))
      const applied = await apply({
        d,
        task,
        sleep,
        lib,
        page: desk?.page,
        peer,
        workspace: fenced.workspace,
        dir: join(DATA, task.reference),
      })
      const made = await judge(applied?.said ?? '', [])
      result.validated = { empty, made }
      result.check = {
        pass: !empty.pass && made.pass,
        facts: { failsOnNothing: !empty.pass, passesOnReference: made.pass },
      }
      result.calls = 0
      await desk?.shot('reference').catch(() => undefined)
    } else if (result.environment === undefined) {
      if (task.seed !== undefined)
        cpSync(join(DATA, task.seed), fenced.workspace, { recursive: true })
      const started = Date.now()
      d.session('task')
      result.turns = []
      for (const [at, words] of task.turns.entries()) {
        const stopped = await turn('task', worded(words), at + 1, Number(flags.minutes))
        result.turns.push({ stopped, seconds: Math.round((Date.now() - started) / 1000) })
        if (stopped !== 'ended') break
      }
      result.seconds = Math.round((Date.now() - started) / 1000)
      result.cards = cards
      result.said = lastSaid(d, 'task')
      writeFileSync(d.file('task.history.json'), d.history('task', { json: true }))
      writeFileSync(d.file('task.history.txt'), d.history('task'))
      await desk?.shot('task').catch(() => undefined)
      Object.assign(result, usageOf(d.file('exchanges.jsonl')))
      const audit = spawnSync(
        process.execPath,
        [
          join(HERE, 'audit.mjs'),
          '--workspace',
          fenced.workspace,
          ...fenced.allow.flatMap(path => ['--allow', path]),
          ...[...fenced.forbid, TREE].flatMap(path => ['--forbid', path]),
          d.file('task.history.json'),
        ],
        { encoding: 'utf8' },
      )
      writeFileSync(d.file('audit.json'), audit.stdout)
      const audited = JSON.parse(audit.stdout)
      result.calls = audited.calls
      result.audit = { reads: audited.reads, denied: audited.denied, told: audited.told }
      if (result.exchanges === 0) result.environment = 'no request reached the model'
      result.check = await judge(
        result.said,
        JSON.parse(readFileSync(d.file('task.history.json'), 'utf8')).body.entries,
      )
      // What the checker's own sessions asked of the model is not the task's.
      result.checking = usageOf(d.file('exchanges.jsonl')).cost - result.cost
    }
  } catch (failure) {
    result.environment = `the run broke: ${String(failure?.stack ?? failure)}`
  } finally {
    keep()
    await desk?.close().catch(() => undefined)
    slot?.()
    await peer?.stop?.()
    const down = await d.down()
    if (down.gone === false) d.forceStop(down.pid)
    leave()
  }
  process.exit(0)
}
