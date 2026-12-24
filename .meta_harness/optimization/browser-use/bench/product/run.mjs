#!/usr/bin/env node
// Runs the tasks of a browser benchmark on real deployments of this tree: each task in a deployment of its own, in the
// default agent of the release, with the tools, the prompts and the limits the product has. Nothing is added for the
// benchmark but the words of the task (protocols.mjs).
// usage: node run.mjs --bench <real-v2|odysseys2|webvoyager> --tasks <file> --out <dir outside every source tree>
//          --install <dir> --model <route> [--effort high] [--task <id>]... [--parallel 4] [--max-usd <n>]
//          [--behind yes]        run although the integration track has newer commits
//          [--script <file>]     a model script instead of the model: no model money (a lab script, `provider: []`)
// Left behind per task: result.json, evidence.json, history.json, forwarded.jsonl; for all: ledger.json, run.json.
// Started again, it goes on: a task with a verdict or with its evidence is not run again.
import { spawn, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { benchDistribution } from '../../../authoring/bench/distribution.mjs'
import { fence } from '../../../authoring/bench/fence.mjs'
import { usageOf } from '../../../authoring/bench/usage.mjs'
import { callsOf, filesIn, picturesIn, traceOf } from './evidence.mjs'
import { PROTOCOLS } from './protocols.mjs'
import { begins, ends, mayRun, NOT_RUN, standingOf } from './record.ts'
import { finalStateIn, realScore } from './score.mjs'
import { gatewayKey, readTasks } from './tasks.mjs'

const HERE = import.meta.dirname
const TREE = resolve(HERE, '../../../../..')
const HOST = 'Omne Agent Browser.app'
const { values: opt } = parseArgs({
  options: {
    bench: { type: 'string' },
    tasks: { type: 'string' },
    out: { type: 'string' },
    install: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string', default: 'high' },
    task: { type: 'string', multiple: true },
    parallel: { type: 'string', default: '4' },
    'max-usd': { type: 'string' },
    behind: { type: 'string' },
    script: { type: 'string' },
    one: { type: 'string' },
  },
})
for (const need of ['bench', 'tasks', 'out', 'install', 'model'])
  if (opt[need] === undefined) {
    console.error(`run.mjs: --${need} is missing; see the head of this file`)
    process.exit(2)
  }
const protocol = PROTOCOLS[opt.bench]
if (protocol === undefined) throw new Error(`no protocol for ${opt.bench}`)
const [OUT, INSTALL] = [resolve(opt.out), resolve(opt.install)]
if (OUT.startsWith(`${TREE}/`) || INSTALL.startsWith(`${TREE}/`))
  throw new Error('--out and --install are outside every source tree')
const tasks = readTasks(opt.bench, opt.tasks).filter(({ id }) => !opt.task || opt.task.includes(id))
if (tasks.length === 0) throw new Error('no such task')
const sleep = ms => new Promise(done => setTimeout(done, ms))
const readJson = (file, none) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : none)
process.env.L_TREE = TREE
process.env.L_INSTALL = INSTALL
const { deployment } = await import(join(TREE, 'apps/harness-server/tests/journeys/lib.mjs'))

const git = (...args) => spawnSync('git', args, { cwd: TREE, encoding: 'utf8' })

/** What is deployed is committed, and nothing newer is on the integration track. */
function provenance() {
  const track = 'origin/integration/mainline'
  if (git('fetch', '--quiet', 'origin', 'integration/mainline').status !== 0)
    throw new Error('the track cannot be read')
  const changed = git('status', '--porcelain', '--', 'packages', 'apps').stdout.trim()
  if (changed !== '')
    throw new Error(`the product of this tree has changes that are not committed:\n${changed}`)
  const behind = Number(git('rev-list', '--count', `HEAD..${track}`).stdout)
  if (behind > 0 && opt.behind !== 'yes')
    throw new Error(
      `the track is ${String(behind)} commits ahead of this tree: merge it, or say --behind yes`,
    )
  return {
    head: git('rev-parse', 'HEAD').stdout.trim(),
    track: git('rev-parse', track).stdout.trim(),
    behind,
  }
}

/** One install of this head for all tasks, with the program the browser runs in: a deployment without it has no
 * Browser and says so only in its log. The lab entry is the same server; it takes the script that reads a final state. */
function installed() {
  const done = spawnSync('pnpm', ['run', 'build'], { cwd: TREE, encoding: 'utf8' })
  if (done.status !== 0) throw new Error(`the build failed:\n${done.stdout.slice(-2000)}`)
  mkdirSync(INSTALL, { recursive: true })
  deployment(join(OUT, '.install')).install()
  const app = join(INSTALL, 'server', 'agent-browser', HOST)
  if (!existsSync(app)) {
    mkdirSync(join(INSTALL, 'server', 'agent-browser'), { recursive: true })
    const made = join(
      TREE,
      'apps/agent-browser/out',
      process.arch === 'arm64' ? 'mac-arm64' : 'mac',
      HOST,
    )
    cpSync(made, app, { recursive: true, verbatimSymlinks: true })
  }
  const lab = join(INSTALL, 'lab')
  if (!existsSync(lab)) {
    mkdirSync(join(lab, 'server', 'dist'), { recursive: true })
    const entry = pathToFileURL(join(INSTALL, 'server/dist/lab/bin.js')).href
    writeFileSync(join(lab, 'server/dist/bin.js'), `await import(${JSON.stringify(entry)})\n`)
    symlinkSync(join(INSTALL, 'cli'), join(lab, 'cli'))
    for (const name of ['server.head', 'cli.head'])
      copyFileSync(join(INSTALL, name), join(lab, name))
  }
}

async function all() {
  mkdirSync(OUT, { recursive: true })
  const from = provenance()
  installed()
  const said = {
    bench: opt.bench,
    model: opt.model,
    effort: opt.effort,
    tasks: resolve(opt.tasks),
    listed: tasks.length,
    protocol: { minutes: protocol.minutes, requests: protocol.requests },
    ...from,
    moved: tasks.filter(({ published }) => published !== undefined).map(({ id }) => id),
  }
  const before = readJson(join(OUT, 'run.json'), said)
  for (const key of ['bench', 'model', 'effort', 'head'])
    if (before[key] !== said[key])
      throw new Error(`${OUT} is a run with ${key} ${before[key]}, not ${said[key]}`)
  writeFileSync(join(OUT, 'run.json'), JSON.stringify(said, null, 1))
  const ledger = readJson(join(OUT, 'ledger.json'), {})
  const put = (id, log) => {
    ledger[id] = log
    writeFileSync(join(OUT, 'ledger.json'), JSON.stringify(ledger, null, 1))
  }
  let spent = tasks.reduce(
    (sum, { id }) => sum + (readJson(join(OUT, id, 'result.json'), {}).cost ?? 0),
    0,
  )
  const most = opt['max-usd'] === undefined ? Infinity : Number(opt['max-usd'])
  const env = {
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    HOME: homedir(),
    USER: userInfo().username,
    LANG: 'en_US.UTF-8',
    TMPDIR: process.env.TMPDIR ?? '/tmp',
  }
  const queue = tasks.filter(({ id }) => mayRun(ledger[id] ?? NOT_RUN))
  const worker = async () => {
    for (let task = queue.shift(); task !== undefined; task = queue.shift()) {
      while (mayRun(ledger[task.id] ?? NOT_RUN) && spent < most) {
        put(task.id, begins(ledger[task.id] ?? NOT_RUN))
        const dir = join(OUT, task.id)
        rmSync(dir, { recursive: true, force: true })
        mkdirSync(dir, { recursive: true })
        await new Promise(done => {
          const child = spawn(
            process.execPath,
            [fileURLToPath(import.meta.url), ...process.argv.slice(2), '--one', task.id],
            {
              env,
              stdio: ['ignore', 'pipe', 'pipe'],
            },
          )
          let printed = ''
          for (const stream of [child.stdout, child.stderr])
            stream.on('data', chunk => (printed += chunk))
          child.on('exit', () => {
            writeFileSync(join(dir, 'run.log'), printed)
            done()
          })
        })
        const result = readJson(join(dir, 'result.json'), { environment: 'the run left no result' })
        spent += result.cost ?? 0
        // Where a model judges, the evidence is what this run is for; its score comes from judge.mjs.
        const end = result.environment === undefined ? 'scored' : 'environment'
        put(task.id, ends(ledger[task.id], end, result.score ?? 0))
        console.log(
          [
            task.id,
            result.environment ?? (protocol.judge === null ? result.score : 'to be judged'),
            result.stopped,
            `${String(result.seconds)}s`,
            `${String(result.exchanges)} requests`,
            `$${(result.cost ?? 0).toFixed(4)}`,
          ].join('\t'),
        )
      }
    }
  }
  await Promise.all(Array.from({ length: Number(opt.parallel) }, worker))
  if (spent >= most) console.log(`stopped at $${spent.toFixed(2)} of $${String(most)}`)
  const standing = standingOf(tasks.map(({ id }) => ledger[id] ?? NOT_RUN))
  console.log(
    JSON.stringify(
      protocol.judge === null
        ? standing
        : {
            ...standing,
            strict: undefined,
            ofScored: undefined,
            note: 'scores come from judge.mjs',
          },
    ),
  )
  process.exit(0)
}

const FINAL = 'browser-bench-read-the-final-state'
/** The state of a REAL site is in the storage of the session's own browser: a program of the product reads it there,
 * after the run, asked for by a script and not by the model. */
const finalScript = url => {
  const id = `${FINAL.replaceAll('-', '_')}_1`
  const code = `const { tab } = await Browser.open({ url: ${JSON.stringify(url)} });
await Browser.act({ tab, steps: [{ do: "wait", text: "finalstate" }] });
let cursor = null, at = 0;
do {
  const part = await Browser.read({ tab, what: "text", limit: 64000, ...(cursor === null ? {} : { cursor }) });
  await Files.write({ path: ".final-state.txt", text: part.content, mode: at === 0 ? "replace" : "append" });
  cursor = part.cursor; at += 1;
} while (cursor !== null);
return at;`
  return {
    steps: [
      {
        when: { has: [FINAL], lacks: [id] },
        call: [
          {
            id,
            tool: 'Code',
            arguments: { command: 'execute', intent: 'Read the final state.', code },
          },
        ],
      },
      { when: { has: [id], lacks: [] }, say: 'Read.' },
    ],
    provider: [],
  }
}

async function one(task) {
  process.env.L_INSTALL = join(INSTALL, 'lab')
  const dir = join(OUT, task.id)
  const d = deployment(dir)
  const fenced = fence(d.dir, INSTALL)
  const result = { id: task.id, model: opt.model, effort: opt.effort }
  const json = text => {
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  }
  const asked = argv => {
    const done = d.omne(argv)
    const body = json(done.stdout)?.body
    if (done.status !== 0 || body === undefined)
      throw new Error(`omne ${argv[0]}: ${done.stdout.slice(0, 300)}${done.stderr.slice(0, 300)}`)
    return body
  }
  const forwarded = () =>
    existsSync(d.file('forwarded.jsonl'))
      ? readFileSync(d.file('forwarded.jsonl'), 'utf8')
          .split('\n')
          .filter(Boolean)
          .map(line => JSON.parse(line))
      : []
  const ended = () => d.history('task').match(/^#\d+ run\.terminal:.*$/gmu) ?? []
  const started = Date.now()
  try {
    const needed = protocol.needs(task)
    if (needed !== null) {
      const there = await fetch(needed, { signal: AbortSignal.timeout(30_000) }).catch(failure => ({
        status: String(failure),
      }))
      if (there.status !== 200)
        throw new Error(`the site of the task is gone: ${needed} answers ${String(there.status)}`)
    }
    const script =
      opt.script === undefined
        ? { steps: [], provider: [{ has: [], lacks: [] }] }
        : JSON.parse(readFileSync(opt.script, 'utf8'))
    writeFileSync(d.file('script.json'), JSON.stringify(script))
    const distribution = benchDistribution(INSTALL, 1, opt.model)
    writeFileSync(d.file('serve.distribution.json'), JSON.stringify(distribution))
    await d.up({
      key: gatewayKey(),
      setup: ['--shell', fenced.shell],
      args: [
        '--distribution',
        d.file('serve.distribution.json'),
        '--model-script',
        d.file('script.json'),
      ],
      waitMs: 300_000,
      serveEnv: {
        NODE_OPTIONS: `--import ${join(HERE, 'forward.mjs')}`,
        BROWSER_BENCH_FORWARDED: d.file('forwarded.jsonl'),
      },
    })
    const place = asked(['workspace', 'register', fenced.workspace])
    asked([
      'setting',
      'set',
      'openrouter',
      'model-reasoning-efforts',
      '--value',
      JSON.stringify({ [opt.model]: opt.effort }),
    ])
    const session = d.session('task', 'coding', place)
    const mode = asked(['read-permission-mode', '--session', session])
    asked([
      'change-permission-mode',
      '--session',
      session,
      '--mode',
      'bypass-permissions',
      '--expected-revision',
      String(mode.revision),
    ])
    asked(['list-browser-tabs', '--session', session])
    const began = Date.now()
    d.say('task', protocol.words(task))
    result.declined = 0
    for (;;) {
      await sleep(3000)
      if (ended().length > 0) {
        result.stopped = /ended: (\w+)/u.exec(ended().at(-1))?.[1] ?? 'ended'
        break
      }
      // Nobody is here: a card is declined at once, as somebody who does not want to be asked would.
      for (const { card } of asked([
        'list-cards',
        '--state',
        'pending',
        '--session',
        session,
        '--limit',
        '20',
      ]).items ?? []) {
        d.omne([
          'submit-reply',
          '--request',
          card.ref.request.requestId,
          '--card',
          card.ref.cardId,
          '--revision',
          card.revision,
          '--decline',
        ])
        result.declined += 1
      }
      const requests = forwarded().filter(({ part }) => part === 'request').length
      const over =
        (Date.now() - began) / 60_000 >= protocol.minutes
          ? 'time'
          : protocol.requests !== null && requests >= protocol.requests
            ? 'requests'
            : null
      if (over !== null) {
        result.stopped = over
        const run = /^#\d+ run\.started: Run (\S+)/mu.exec(d.history('task'))?.[1]
        d.omne(['cancel-run', '--session', session, '--run', run])
        for (let waited = 0; waited < 40 && ended().length === 0; waited += 1) await sleep(1500)
        break
      }
    }
    result.seconds = Math.round((Date.now() - began) / 1000)
    writeFileSync(d.file('history.json'), d.history('task', { json: true }))
    const { entries } = JSON.parse(readFileSync(d.file('history.json'), 'utf8')).body
    result.calls = callsOf(entries)
    const exchanges = forwarded()
    Object.assign(result, usageOf(d.file('forwarded.jsonl')))
    if (
      opt.script === undefined &&
      !exchanges.some(({ part, status }) => part === 'response' && status === 200)
    )
      throw new Error('no request reached the model')
    if (/"kind":"child-exited"[^}]*"signal":"SIG/u.test(d.read('serve.out')))
      throw new Error('a process of the server was killed')
    if (/browser[^\n]*not (?:offered|provided)/iu.test(d.read('serve.err')))
      throw new Error('the deployment has no Browser')
    const { said, trace } = traceOf(entries)
    const evidence = {
      said,
      trace,
      files: filesIn(fenced.workspace),
      pictures: picturesIn(exchanges),
    }
    writeFileSync(d.file('evidence.json'), JSON.stringify(evidence))
    const url = protocol.finalState(task)
    if (url !== null) result.score = await scoreOfState(task, url)
  } catch (failure) {
    result.environment = String(failure?.stack ?? failure).slice(0, 1200)
  } finally {
    result.wall = Math.round((Date.now() - started) / 1000)
    writeFileSync(d.file('result.json'), JSON.stringify(result, null, 1))
    const down = await d.down()
    if (down.gone === false) d.forceStop(down.pid)
  }
  process.exit(0)

  async function scoreOfState({ evals }, url) {
    writeFileSync(d.file('script.json'), JSON.stringify(finalScript(url)))
    const kept = join(fenced.workspace, '.final-state.txt')
    const runs = ended().length
    d.say('task', FINAL)
    for (let waited = 0; waited < 120 && ended().length <= runs; waited += 1) await sleep(1500)
    writeFileSync(d.file('final-state.history.json'), d.history('task', { json: true }))
    if (!existsSync(kept)) throw new Error('the final state was not read')
    const state = finalStateIn(readFileSync(kept, 'utf8'))
    if (state === null)
      throw new Error(`the final state is no JSON (${String(statSync(kept).size)} bytes)`)
    writeFileSync(d.file('final-state.json'), JSON.stringify(state))
    writeFileSync(d.file('check.py'), evals[0].script_source)
    const checked = spawnSync('python3', ['-I', d.file('check.py'), d.file('final-state.json')], {
      encoding: 'utf8',
      timeout: 60_000,
    })
    const score = realScore(checked)
    if (score === null)
      throw new Error(
        `the checker gave no verdict: ${checked.stdout}${checked.stderr}`.slice(0, 600),
      )
    return score
  }
}

if (opt.one === undefined) await all()
else await one(tasks.find(({ id }) => id === opt.one))
