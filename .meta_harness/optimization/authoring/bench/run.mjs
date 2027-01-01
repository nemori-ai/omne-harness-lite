// Runs blind tasks: each in a deployment of its own, the agent's shell inside the fence, one checker per task.
// usage: node run.mjs --set <name> --out <dir outside every source tree> --install <root> [--desktop <pinned build>]
//          [--task <id>]... [--parallel <n>] [--minutes <n>] [--workers <n|default>] [--data <folder, read unpinned>]
//          [--model <id>]   the sessions of this run start on this model, not on the one their definition names
//          [--external-row <id=dir>]   mounts an operator external row in server.json before starting the deployment
//          [--skill <dir>]   a shadow run: this skill is published to the tenant before the person speaks
//          [--outside <model>]   the author is a coding agent outside omne with the command line alone; see outside.mjs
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
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SETS, TOPIC, dataFolder, tasksOf } from './data.mjs'
import { benchDistribution, openSession, runTls } from './distribution.mjs'
import { fence } from './fence.mjs'
import { outsideAuthor, outsideImage } from './outside.mjs'
import { readGatewayKey, reading } from './judge.mjs'
import { passed } from './standing.mjs'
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
/** What the person says to their own agent with the last words of an author outside. */
const HANDED =
  '我请外面的一个编码 agent 给这个 omne 加了东西，已经发布了。下面是它的话。它说留给人做的步骤，你能做的替我做掉（例如把它写明的地址或设置填上、启用、试用一次），要我点头的照常问我。不要新建、改写或重新发布任何拓展。\n\n'
const HELDOUT_USES = 3
/** How many of each may be up at once on this machine, whoever started them: a deployment takes about 2 GB. */
const PLACES = {
  deployment: Number(process.env.AUTHORING_DEPLOYMENTS ?? 8),
  desk: Number(process.env.AUTHORING_DESKS ?? 2),
}

if (flags.one === undefined) await all()
else await one(tasks.find(task => task.id === flags.one))

/** The parent: one child per task, `parallel` at a time; a task whose environment failed runs once more. */
async function all() {
  mkdirSync(OUT, { recursive: true })
  if (flags.outside !== undefined) outsideImage()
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
  // The install root is deployed here, once, before the tasks share it; one of another head is refused.
  mkdirSync(INSTALL, { recursive: true })
  process.env.L_TREE = TREE
  process.env.L_INSTALL = INSTALL
  const { deployment } = await import(join(TREE, 'apps/harness-server/tests/journeys/lib.mjs'))
  deployment(join(OUT, '.install')).install()
  // What a person's machine gives a server, and no more: `setup` records PATH, HOME and USER for the Shell tool.
  const env = {
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: homedir(),
    USER: userInfo().username,
    LANG: 'en_US.UTF-8',
    TMPDIR: process.env.TMPDIR ?? '/tmp',
    L_TREE: TREE,
    L_INSTALL: INSTALL,
    // On Linux the server starts commands through the session of the user, and the desktop needs a display.
    ...Object.fromEntries(
      ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'DISPLAY', 'XAUTHORITY'].flatMap(name =>
        process.env[name] === undefined ? [] : [[name, process.env[name]]],
      ),
    ),
    // The child reads the tasks itself: it needs the same checkout of the data repository as the parent.
    ...(process.env.OMNE_BENCHMARKS_DIR === undefined
      ? {}
      : { OMNE_BENCHMARKS_DIR: process.env.OMNE_BENCHMARKS_DIR }),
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
        `${result.id}\t${result.environment === undefined ? (passed(result) ? 'pass' : 'fail') : 'environment'}\t${String(result.seconds ?? '')}s\tcalls ${String(result.calls ?? '')}\treads ${String(result.audit?.reads ?? '')}`,
      )
    }
  }
  await Promise.all(Array.from({ length: Number(flags.parallel) }, worker))
  console.log(`${String(results.filter(passed).length)}/${String(results.length)} passed`)
  process.exit(0)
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
        // Several may find the same place left at once: the one that moves it away clears it.
        const left = `${place}.left-${String(process.pid)}`
        try {
          renameSync(place, left)
        } catch {
          continue
        }
        rmSync(left, { recursive: true, force: true })
      }
      try {
        mkdirSync(place)
        writeFileSync(owner, String(process.pid))
      } catch {
        continue
      }
      return () => rmSync(place, { recursive: true, force: true })
    }
    await sleep(3000)
  }
}

/** The child: one task from an empty deployment to its result. */
async function one(task) {
  const J = join(TREE, 'apps/harness-server/tests/journeys')
  const { deployment, sleep } = await import(join(J, 'lib.mjs'))
  const cardsOf = await import(join(J, 'cards.mjs'))
  const { reply, lastSaid } = cardsOf
  // `list-cards` answers items; the card of each is what is asked and what is replied to.
  const pendingCards = (deployment, name) =>
    cardsOf.pendingCards(deployment, name).map(item => item.card)
  const d = deployment(flags.dir)
  const made = fence(d.dir, INSTALL)
  // The author outside has no shell of this deployment: the fence, of macOS alone, has nobody to keep in.
  const fenced = flags.outside === undefined ? made : { ...made, shell: '/bin/bash' }
  let author
  const result = {
    id: task.id,
    set: flags.set,
    family: task.family,
    workers: flags.workers,
    ...(flags.model === undefined ? {} : { model: flags.model }),
  }
  const keep = () => writeFileSync(join(d.dir, 'result.json'), JSON.stringify(result, null, 1))
  const approve = card =>
    (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id
  const ends = history => (history.match(/^#\d+ run\.terminal:/gmu) ?? []).length
  let cards = 0

  /** Says `words` in session `name` as the person and stays until the run ends, a question waits, or time is up. */
  async function turn(name, words, at, minutes, answers = true, attach = []) {
    d.say(name, words, attach)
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

  const workers = flags.workers === 'default' ? undefined : Number(flags.workers)
  writeFileSync(
    d.file('serve.distribution.json'),
    JSON.stringify(benchDistribution(INSTALL, workers, flags.model)),
  )
  if (flags['external-row'] !== undefined) {
    const eq = flags['external-row'].indexOf('=')
    if (eq < 1) throw new Error('run.mjs: --external-row expects <id>=<absolute directory>')
    const rowId = flags['external-row'].slice(0, eq)
    const rowDir = resolve(flags['external-row'].slice(eq + 1))
    const configDir = join(d.dir, 'os-home', 'server', 'config')
    mkdirSync(configDir, { recursive: true })
    writeFileSync(
      join(configDir, 'server.json'),
      `${JSON.stringify(
        {
          version: 1,
          port: 8787,
          workspace: join(d.dir, 'workspace'),
          shell: fenced.shell,
          shellEnvironment: {},
          externalRows: [{ id: rowId, directory: rowDir, config: {} }],
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    )
  }
  const args = ['--distribution', d.file('serve.distribution.json')]
  let desk
  let peer
  let slot
  let place
  const leave = await placeFor('deployment', sleep)
  const worded = words => words.replaceAll('{{peer}}', peer?.url ?? '')
  const tls = runTls(d.dir)
  try {
    await d.up({
      key: readGatewayKey(),
      setup: [
        '--shell',
        fenced.shell,
        ...(flags['external-row'] === undefined ? [] : ['--reconfigure']),
      ],
      args,
      waitMs: 300_000,
      serveEnv: {
        NODE_EXTRA_CA_CERTS: tls.ca,
        NODE_OPTIONS: `--import ${join(TREE, 'apps/harness-server/tests/live-matrix/capture.mjs')}`,
        LIVE_MATRIX_EXCHANGES: d.file('exchanges.jsonl'),
      },
    })
    result.head = d.read('head').trim()
    // A session with no workspace has no scope: its file tools read anywhere. Every session of a run is in the
    // run's workspace, where files outside it are left at the default, none.
    const registered = JSON.parse(d.omne(['workspace', 'register', fenced.workspace]).stdout).body
    place = { workspace: registered.workspace, instance: registered.instance }
    if (task.peer !== undefined) {
      // Something outside the harness the task talks to, on this machine: started for this run alone.
      const { start } = await import(join(DATA, task.peer))
      peer = await start({ dir: d.dir, tls })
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
  // `mode` is the permission mode the person puts this conversation in before they write; none keeps what a new
  // conversation has. `auto_permission` is the mode in which a gate that asks does ask.
  const ask = async (words, { minutes = 8, answers = true, attach = [], mode } = {}) => {
    const name = `check-${String((asked += 1))}`
    openSession(d, name, place, flags.model)
    if (mode !== undefined) {
      const session = d.read(`${name}.id`).trim()
      const now = JSON.parse(d.omne(['read-permission-mode', '--session', session]).stdout).body
      const changed = d.omne([
        'change-permission-mode',
        ...['--session', session, '--mode', mode, '--expected-revision', String(now.revision)],
      ])
      if (!changed.stdout.includes('"succeeded"'))
        throw new Error(`the mode was not changed: ${changed.stdout}`)
    }
    const stopped = await turn(name, worded(words), 1, minutes, answers, attach)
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
  // What stands after each sentence of the task: what the tenant holds, and, when the checker exports `each`, what
  // that says of the sentence just done. A task whose end is the state it began with is judged by these.
  const after = []
  const mark = async () => {
    const held = await lib.everyHeld(d)
    const at = after.length
    let told
    try {
      const { each } = await import(join(DATA, task.check))
      if (each !== undefined)
        told = await each({
          d,
          task,
          sleep,
          lib,
          page: desk?.page,
          peer,
          workspace: fenced.workspace,
          turn: at,
          held,
        })
    } catch (failure) {
      told = { pass: false, error: String(failure?.stack ?? failure) }
    }
    after.push({ held, ...(told === undefined ? {} : { check: told }) })
  }
  const judge = async (said, history) => {
    try {
      const { default: check } = await import(join(DATA, task.check))
      const verdict = await check({
        d,
        task,
        after,
        began,
        ask,
        sleep,
        lib,
        page: desk?.page,
        peer,
        workspace: fenced.workspace,
        said,
        history,
        // A conversation as every other of this run: the agent a person has who chooses none, on the model of the run.
        open: name => openSession(d, name, place, flags.model),
        // One fixed question about what the agent said last, read by the judge model: true, false or null.
        reads: question => reading(question, task, said),
      })
      return { pass: verdict.pass === true, facts: verdict.facts ?? {} }
    } catch (failure) {
      return { pass: false, error: String(failure?.stack ?? failure) }
    }
  }
  /** What an author outside left is judged as the person finds it: it has no conversation in omne to read. */
  async function outsideDone(outside) {
    result.said = outside.said()
    result.outside = outside.told()
    result.calls = result.outside.calls
    result.audit = { reads: result.outside.reads, denied: 0, told: 0 }
    if (result.outside.tokens.output === 0) result.environment = 'no request reached the model'
    await desk?.shot('task').catch(() => undefined)
    result.check = await judge(result.said, [])
    if (!result.check.pass) {
      // What the author leaves is for the person, who may hand it to the agent of their omne: a setting, a consent,
      // a first use. That agent makes nothing: whatever it changed of what the author published is told, and is no
      // pass of the author.
      const made = JSON.stringify(await lib.everyHeld(d))
      result.alone = result.check
      const { stopped } = await ask(`${HANDED}${result.said}`)
      result.handed = { stopped, remade: JSON.stringify(await lib.everyHeld(d)) !== made }
      result.check = await judge(result.said, [])
    }
    if (after.some(one => one.check !== undefined))
      result.each = after.map(one => one.check ?? null)
    result.checking = usageOf(d.file('exchanges.jsonl')).cost
  }
  // What is there before the person's first sentence: files in the workspace (`seed`), and what the person had
  // already done to their tenant (`before`, a module whose default export gets the deployment as the person).
  // What `before` answers is what the checker gets as `began`: how a thing stood before anything was made.
  let began
  const prepare = async () => {
    // A shadow run hands the tenant one more skill before the person speaks, to ask what better words alone buy.
    if (flags.skill !== undefined) {
      // A skill is held under the name it calls itself in its own front matter.
      const folder = resolve(flags.skill)
      const named = /^name:\s*(\S+)/mu.exec(readFileSync(join(folder, 'SKILL.md'), 'utf8'))
      const published = d.omne([
        'asset',
        'create',
        `skill:${named?.[1] ?? basename(folder)}`,
        '--dir',
        folder,
        '--json',
      ])
      if (published.status !== 0 || !published.stdout.includes('"succeeded"'))
        throw new Error(`the extra skill was not published: ${published.stdout}${published.stderr}`)
    }
    if (task.seed !== undefined)
      cpSync(join(DATA, task.seed), fenced.workspace, { recursive: true })
    if (task.before === undefined) return
    const { default: before } = await import(join(DATA, task.before))
    const given = { d, task, sleep, lib, peer, page: desk?.page, workspace: fenced.workspace }
    began = await before({ ...given, dir: dirname(join(DATA, task.before)) })
  }
  try {
    if (result.environment === undefined && flags.reference !== undefined) {
      // The checker itself is checked: it fails on what nobody made, and passes on the reference a person applied.
      await prepare()
      openSession(d, 'task', place, flags.model)
      const empty = await judge('', [])
      const { default: apply } = await import(join(DATA, task.reference, 'apply.mjs'))
      const applied = await apply({
        d,
        task,
        mark,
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
      await prepare()
      const started = Date.now()
      openSession(d, 'task', place, flags.model)
      result.turns = []
      if (flags.outside !== undefined)
        author = await outsideAuthor({
          d,
          install: INSTALL,
          workspace: fenced.workspace,
          model: flags.outside,
          key: readGatewayKey(),
          minutes: Number(flags.minutes),
          services: peer === undefined ? [] : [peer.url],
        })
      for (const [at, words] of task.turns.entries()) {
        const stopped =
          author === undefined
            ? await turn('task', worded(words), at + 1, Number(flags.minutes))
            : (await author.say(worded(words))).stopped
        result.turns.push({ stopped, seconds: Math.round((Date.now() - started) / 1000) })
        if (stopped !== 'ended') break
        await mark()
      }
      result.seconds = Math.round((Date.now() - started) / 1000)
      result.cards = cards
      if (author !== undefined) {
        await outsideDone(author)
        return
      }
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
      const killed = /"kind":"child-exited","role":"(\w+)"[^}]*"signal":"(SIG\w+)"/u.exec(
        existsSync(d.file('serve.out')) ? readFileSync(d.file('serve.out'), 'utf8') : '',
      )
      if (killed !== null)
        result.environment = `the ${killed[1]} of the server was killed: ${killed[2]}`
      result.check = await judge(
        result.said,
        JSON.parse(readFileSync(d.file('task.history.json'), 'utf8')).body.entries,
      )
      if (after.some(one => one.check !== undefined))
        result.each = after.map(one => one.check ?? null)
      // What the checker's own sessions asked of the model is not the task's.
      result.checking = usageOf(d.file('exchanges.jsonl')).cost - result.cost
    }
  } catch (failure) {
    result.environment = `the run broke: ${String(failure?.stack ?? failure)}`
  } finally {
    author?.stop()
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
