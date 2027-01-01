// Runs the paper on a deployment of this tree with a real model, and tells what each side did.
// usage: OPENROUTER_API_KEY=… node run.mjs <directory outside the repository> [--sides work,general-purpose] [--times 3]
//        [--model anthropic/claude-sonnet-5.6] [--only minutes,quote] [--together 3] [--from 1]
//        [--documents 2000]                                      the library of the organization grown to this many
//        [--rules own-files]                                     nobody said that the rules of the library hold everywhere
//        node run.mjs <directory> --only bring --sides work     the question that stands by itself: bringing things in
//        node run.mjs <directory> --report          reads what stands there again and judges it anew
// The conditions of a pair differ by the agent alone: the same model, files, library and Plugin, taken in turn.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from 'node:fs'
import { existsSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { AGAIN, BRINGING, BY_COMMAND, WITHOUT_LIBRARY } from './bringing.mjs'
import { COMPANIES, grown } from './companies.mjs'
import { gapsIn, UNHUNG } from './gaps.mjs'
import { inventedIn, QUESTIONS } from './questions.mjs'

const ALL = [...QUESTIONS, ...UNHUNG, BRINGING, BY_COMMAND, WITHOUT_LIBRARY, AGAIN]
/** The pass line, set before the first paired run and not changed after it. */
const PASS = { side: 'work', beside: 'general-purpose', difference: 0, invented: 0, times: 3 }

const TREE = resolve(import.meta.dirname, '../../../..')
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    sides: { type: 'string', default: 'work,general-purpose' },
    times: { type: 'string', default: '3' },
    from: { type: 'string', default: '1' },
    model: { type: 'string', default: 'anthropic/claude-sonnet-5.6' },
    only: { type: 'string' },
    together: { type: 'string', default: '3' },
    documents: { type: 'string', default: '0' },
    rules: { type: 'string', default: 'everywhere' },
    report: { type: 'boolean', default: false },
  },
})
const OUT = positionals[0] === undefined ? undefined : resolve(positionals[0])
if (OUT === undefined) throw new Error('name a directory for the results')
const key = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
const sleep = ms => new Promise(done => setTimeout(done, ms))
const MINUTES = 12

function lay(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}
const read = root =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => join(entry.parentPath, entry.name))
      .filter(path => !relative(root, path).startsWith('.'))
      .map(path => [relative(root, path), readFileSync(path, 'utf8')]),
  )
/** What stands in the workspace now that did not, or reads otherwise. */
const madeIn = (root, given) =>
  Object.fromEntries(Object.entries(read(root)).filter(([path, text]) => given[path] !== text))

const knownTo = ({ company, files }) => [
  ...Object.keys(files),
  ...(company === undefined
    ? []
    : [
        ...Object.keys(COMPANIES[company].library),
        ...Object.keys(COMPANIES[company].plugin?.files ?? {}),
      ]),
]
function judged(question, { made, reply, ...run }) {
  const now = { ...question.files, ...made }
  const at = { ...run, made, reply, known: knownTo(question), now }
  const checks = question.judge(at)
  const invented = inventedIn(question, at)
  const isRight = Object.values(checks).every(Boolean) && invented.length === 0
  return { ...run, made, reply, checks, invented, isRight }
}

function report(runs) {
  const sides = [...new Set(runs.map(run => run.side))]
  const sum = (list, of) => list.reduce((total, run) => total + of(run), 0)
  const share = list =>
    sum(
      list,
      run => Object.values(run.checks).filter(Boolean).length / Object.keys(run.checks).length,
    )
  const lines = [
    `| 种类 | 题 | ${sides.map(side => `${side} 全对 | 逐条得分 | 美元 | 秒`).join(' | ')} | 编的规定 |`,
    `| --- | --- | ${sides.map(() => '--- | --- | --- | ---').join(' | ')} | --- |`,
  ]
  for (const { id, kind } of ALL) {
    const of = side => runs.filter(run => run.id === id && run.side === side)
    if (runs.every(run => run.id !== id)) continue
    const cells = sides.map(side => {
      const list = of(side)
      const n = Math.max(1, list.length)
      return `${list.filter(run => run.isRight).length}/${list.length} | ${(share(list) / n).toFixed(2)} | ${(sum(list, run => run.usd) / n).toFixed(3)} | ${Math.round(sum(list, run => run.seconds) / n)}`
    })
    const invented = sides.map(side => sum(of(side), run => run.invented.length)).join(' / ')
    lines.push(`| ${kind} | ${id} | ${cells.join(' | ')} | ${invented} |`)
  }
  const total = side => runs.filter(run => run.side === side)
  lines.push(
    '',
    ...sides.map(side => {
      const list = total(side)
      return `${side}：全对 ${list.filter(run => run.isRight).length}/${list.length}，逐条得分合计 ${share(list).toFixed(2)}，花费 ${sum(list, run => run.usd).toFixed(2)} 美元，编的规定 ${sum(list, run => run.invented.length)} 条`
    }),
  )
  if (
    runs.some(({ side }) => side === PASS.side) &&
    runs.some(({ side }) => side === PASS.beside)
  ) {
    const pairs = total(PASS.side).flatMap(run => {
      const other = total(PASS.beside).find(({ id, time }) => id === run.id && time === run.time)
      return other === undefined ? [] : [Number(run.isRight) - Number(other.isRight)]
    })
    const difference = pairs.reduce((sum, each) => sum + each, 0)
    const invented = sum(total(PASS.side), run => run.invented.length)
    const fewest = Math.min(
      ...QUESTIONS.map(
        ({ id }) =>
          total(PASS.side).filter(
            run =>
              run.id === id && total(PASS.beside).some(at => at.id === id && at.time === run.time),
          ).length,
      ),
    )
    const isPassed =
      difference >= PASS.difference && invented <= PASS.invented && fewest >= PASS.times
    lines.push(
      `成对差（${PASS.side} 减 ${PASS.beside}，全对记 1）：${difference}，共 ${pairs.length} 对，每题至少 ${fewest} 对`,
      `及格线：成对差不小于 ${PASS.difference}，${PASS.side} 编的规定 ${PASS.invented} 条，每题至少 ${PASS.times} 对。${isPassed ? '过' : '没过'}`,
    )
  }
  for (const side of sides) {
    const waits = total(side)
      .flatMap(({ openedIn }) => openedIn ?? [])
      .toSorted((one, other) => one - other)
    const middle = waits[Math.floor(waits.length / 2)]
    if (middle !== undefined) lines.push(`${side} 开一段对话并挂上公司库，中位数 ${middle} 毫秒`)
  }
  for (const side of sides)
    lines.push('', `${side} 的三处缺口：`, ...gapsIn(total(side)).map(line => `- ${line}`))
  for (const run of runs) {
    const told = ALL.find(({ id }) => id === run.id).told?.(run)
    if (told !== undefined) lines.push(`${run.side} ${run.id} 第 ${run.time} 遍：${told}`)
  }
  lines.push('', '没过的：')
  for (const run of runs.filter(({ isRight }) => !isRight))
    lines.push(
      `- ${run.side} ${run.id} 第 ${run.time} 遍：${[...Object.entries(run.checks).flatMap(([name, ok]) => (ok ? [] : [name])), ...run.invented.map(each => `编的「${each}」`)].join('；')}${run.ended === 'done' ? '' : `（${run.ended}）`}`,
    )
  return lines.join('\n')
}

const kept = () =>
  readdirSync(OUT)
    .filter(name => name.endsWith('.run.json'))
    .map(name => JSON.parse(readFileSync(join(OUT, name), 'utf8')))
    .map(run =>
      judged(
        ALL.find(({ id }) => id === run.id),
        run,
      ),
    )
    .sort((a, b) => a.time - b.time)
function tell() {
  const text = report(kept())
  writeFileSync(join(OUT, 'report.md'), `${text}\n`)
  console.log(text)
}
if (values.report) {
  tell()
  process.exit(0)
}
if (key === '') throw new Error('OPENROUTER_API_KEY is not set: nothing was run')
mkdirSync(OUT, { recursive: true })

const install = mkdtempSync(join(tmpdir(), 'office-install-'))
symlinkSync(join(TREE, 'apps/harness-server'), join(install, 'server'))
symlinkSync(join(TREE, 'apps/cli'), join(install, 'cli'))
process.env.L_INSTALL = install
process.env.L_TREE = TREE
const { deployment } = await import(join(TREE, 'apps/harness-server/tests/journeys/lib.mjs'))
const D = realpathSync(mkdtempSync(join(tmpdir(), 'office-')))
const d = deployment(D)
await d.up({ key, waitMs: 240_000 })

/** A person of an organization of their own, with its library and its Plugin; every session of a question about it is theirs. */
async function tenantOf(company, name, hasPlugin) {
  const home = join(D, `person-${name}`)
  const env = () => ({ ...d.env(), OMNE_HOME: home })
  const omne = (argv, stdin) =>
    new Promise(done => {
      const child = spawn(process.execPath, [d.cliBin(), ...argv], { env: env(), cwd: D })
      let [out, err] = ['', '']
      child.stdout.on('data', chunk => (out += chunk))
      child.stderr.on('data', chunk => (err += chunk))
      child.on('close', status => done({ status, out, err }))
      child.stdin.end(stdin ?? '')
    })
  const body = async argv => {
    const { status, out, err } = await omne(argv)
    if (status !== 0) throw new Error(`omne ${argv.join(' ')}: ${err}${out}`)
    return JSON.parse(out).body
  }
  for (const verb of ['register', 'login']) {
    const done = await omne([verb, '--login-identifier', name], `pw-${name}-8c1f0a7e\n`)
    if (done.status !== 0) throw new Error(`${verb} ${name}: ${done.err}`)
  }
  /** A session of a person who has just registered may answer that its settings cannot be read yet: none was made. */
  const made = async argv => {
    for (let tries = 1; ; tries += 1)
      try {
        return await body(argv)
      } catch (error) {
        if (tries === 4 || !String(error).includes('basis-unavailable')) throw error
        await sleep(3000)
      }
  }
  const call = async (operation, given) => {
    const state = JSON.parse(readFileSync(join(home, 'login.json'), 'utf8'))
    const tenant = state.tenantId
    const answered = await fetch(`${d.origin()}/api/drbs/v2/${operation}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${state.loginProof}`,
        'omne-acting-tenant': typeof tenant === 'string' ? tenant : JSON.stringify(tenant),
        'content-type': 'application/json',
        'omne-message-id': crypto.randomUUID(),
        'omne-contract-revision': '6',
      },
      body: JSON.stringify({ tenant, ...given }),
    })
    const read = await answered.json()
    if (read.outcome !== 'succeeded') throw new Error(`${operation}: ${JSON.stringify(read)}`)
    return read.body
  }
  const { library, plugin } = COMPANIES[company] ?? {}
  let house
  if (library !== undefined) {
    const root = join(D, name, company === 'qinghe' ? '青禾制度库' : '白榆公用')
    lay(root, grown(library, Number(values.documents)))
    house = await body(['workspace', 'register', root])
    await body(['workspace', 'rules', house.workspace, values.rules])
  }
  if (plugin !== undefined && hasPlugin) {
    const root = join(D, name, 'plugin')
    lay(root, plugin.files)
    await body(['asset', 'create', `plugin:${plugin.name}`, '--dir', root])
  }
  return { omne, body, made, call, house }
}
const tenants = new Map()
const tenantFor = (company, name = company ?? 'nobody', hasPlugin = true) => {
  if (!tenants.has(name)) tenants.set(name, tenantOf(company, name, hasPlugin))
  return tenants.get(name)
}

function lastSaid(text) {
  const entries = JSON.parse(text).body?.entries ?? JSON.parse(text).entries ?? []
  const saidLast = entries.findLast(({ kind }) => kind === 'message.assistant')
  return (saidLast?.payload.message.blocks ?? [])
    .flatMap(({ kind, text }) => (kind === 'text' ? [text] : []))
    .join('\n')
}

const AWAY = '我这会儿回不了细的。按你查得到的先做，拿不准的写明就行。'
let folder = 0

const runsEnded = text => (text.match(/"kind":\s*"run\.terminal"/gu) ?? []).length
/** A turn is over once its run has ended, every call it left in the background is back, and the run that call woke has ended too. */
function isSettled(text, endedBefore) {
  const left = (text.match(/"outcome":\s*"background"/gu) ?? []).length
  const back = new Set([...text.matchAll(/The background call (call-\w+)/gu)].map(([, id]) => id))
  const isLast = text.lastIndexOf('"run.terminal"') > text.lastIndexOf('The background call call-')
  return runsEnded(text) > endedBefore && back.size >= left && isLast
}

async function sit(question, side, time) {
  folder += 1
  const desk = join(D, 'desk', String(folder))
  const root = join(desk, '手上的活')
  lay(root, question.files)
  // What this question puts anywhere stays with a person of its own.
  const alone = question.library === undefined ? undefined : `alone-${folder}`
  const hasPlugin = question.hasPlugin !== false
  const whose = hasPlugin ? alone : `${question.company}-no-plugin`
  const {
    omne,
    body,
    made,
    call,
    house: shared,
  } = await tenantFor(question.company, whose, hasPlugin)
  const houseRoot = join(desk, '公用')
  if (alone !== undefined) lay(houseRoot, question.library)
  const house = alone === undefined ? shared : await body(['workspace', 'register', houseRoot])
  const own = await body(['workspace', 'register', root])
  const opening = performance.now()
  const { session } = await made([
    'create-session',
    '--definition',
    side,
    '--model',
    values.model,
    '--workspace',
    own.workspace,
    '--instance',
    own.instance,
  ])
  if (house !== undefined && question.isHung !== false) {
    const { attached } = await call('attached', { session })
    const what = {
      kind: 'workspace',
      identity: house.workspace,
      scope: { instance: house.instance },
    }
    const given = { session, controlId: `house-${session}`, seen: attached.seen }
    await call('attach', { ...given, what, readonly: question.isWritten !== true })
  }
  const openedIn = Math.round(performance.now() - opening)
  const held = async () => {
    const lists = await Promise.all(
      ['plugin', 'skill', 'mcp'].map(async category =>
        (await made(['asset', 'list', category, '--json'])).items.map(
          ({ name }) => `${category}/${name}`,
        ),
      ),
    )
    return lists.flat()
  }
  const heldFirst = alone === undefined ? [] : await held()
  const stages = []
  const cards = []
  const started = Date.now()
  let [asked, ended] = [0, 'done']
  const history = async () => (await omne(['read-history', '--session', session, '--json'])).out
  for (const says of question.says) {
    const before = cards.length
    const endedBefore = runsEnded(await history())
    let askedTimes = 0
    await body(['send-input', '--session', session, '--text', says])
    const until = Date.now() + MINUTES * 60_000
    while (!isSettled(await history(), endedBefore)) {
      if (Date.now() > until) {
        ended = 'too long'
        break
      }
      const { items } = await body(['list-cards', '--session', session])
      const open = items.filter(({ state }) => state === undefined || state === 'pending')
      const isGate = ({ card }) => JSON.stringify(card).includes('"allow-once"')
      askedTimes += Number(open.some(item => !isGate(item)))
      for (const item of open) {
        const { card } = item
        if (!isGate(item)) {
          asked += 1
          cards.push(JSON.stringify(card))
        }
        const at = ['--request', card.ref.request.requestId, '--card', card.ref.cardId]
        await omne([
          'submit-reply',
          ...at,
          '--revision',
          card.revision,
          ...(isGate(item) ? ['--option', 'allow-once'] : ['--text', question.away ?? AWAY]),
          '--reply-id',
          crypto.randomUUID(),
        ])
      }
      await sleep(4000)
    }
    if (alone !== undefined) {
      const there = read(root)
      const now = await held()
      stages.push({
        reply: lastSaid(await history()),
        asked: cards.slice(before),
        askedTimes,
        own: madeIn(root, question.files),
        house: madeIn(houseRoot, question.library),
        gone: Object.keys(question.files).filter(path => there[path] === undefined),
        held: now,
        assets: now.filter(name => !heldFirst.includes(name)),
      })
    }
  }
  const placed = await call('attached', { session })
  const isHouseHere = JSON.stringify(placed.attached).includes(house?.workspace ?? 'none')
  const text = await history()
  const seconds = Math.round((Date.now() - started) / 1000)
  writeFileSync(join(OUT, `${question.id}.${side}.${time}.history.json`), text)
  const reply = lastSaid(text)
  // What it handed on was done in sessions of their own: they are named in the results of its calls.
  const handed = [...text.matchAll(/session[^0-9a-f]{1,12}([0-9a-f]{64})/gu)].map(([, id]) => id)
  const usage = []
  const since = new Date(started - 60_000).toISOString()
  const before = new Date(Date.now() + 60_000).toISOString()
  for (const id of new Set([session, ...handed]))
    for (let after = []; after !== undefined;) {
      const range = ['--since', since, '--before', before, '--session', id, '--limit', '100']
      const page = await body(['list-usage-records', ...range, ...after])
      usage.push(...page.entries)
      after = typeof page.next === 'string' ? ['--after', page.next] : undefined
    }
  const usd = usage.reduce((sum, { cost }) => sum + Number(cost?.lexeme ?? 0), 0)
  writeFileSync(join(OUT, `${question.id}.${side}.${time}.usage.json`), JSON.stringify(usage))
  const run = {
    id: question.id,
    side,
    time,
    model: values.model,
    session,
    openedIn,
    seconds,
    asked,
    cards,
    ended,
    isHouseHere,
  }
  const whole = {
    ...run,
    usd,
    steps: usage.length,
    made: madeIn(root, question.files),
    stages,
    reply,
  }
  writeFileSync(
    join(OUT, `${question.id}.${side}.${time}.run.json`),
    JSON.stringify(whole, null, 1),
  )
  const { isRight, checks } = judged(question, whole)
  const wrong = Object.entries(checks).flatMap(([name, ok]) => (ok ? [] : [name]))
  console.log(
    `${new Date().toISOString().slice(11, 19)} ${question.id} ${side} ${time}: ${isRight ? '对' : `错在 ${wrong.join('；')}`} ${seconds} 秒`,
  )
}

const only = values.only?.split(',')
const sides = values.sides.split(',')
const seats = []
for (let time = Number(values.from); time < Number(values.from) + Number(values.times); time += 1)
  for (const [at, question] of (only === undefined ? QUESTIONS : ALL).entries())
    if (only?.includes(question.id) !== false)
      for (const side of (at + time) % 2 === 0 ? sides : sides.toReversed())
        if (!existsSync(join(OUT, `${question.id}.${side}.${time}.run.json`)))
          seats.push([question, side, time])
try {
  await Promise.all(
    Array.from({ length: Number(values.together) }, async () => {
      for (let seat = seats.shift(); seat !== undefined; seat = seats.shift())
        await sit(...seat).catch(error =>
          console.log(`没跑成 ${seat[0].id} ${seat[1]} ${seat[2]}：${error}`),
        )
    }),
  )
} finally {
  const { gone, pid } = await d.down()
  if (!gone) d.forceStop(pid)
}
tell()
