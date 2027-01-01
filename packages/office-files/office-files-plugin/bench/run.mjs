// Runs the paper on a deployment of one tree with a real model and keeps what each question came to.
// The two sides differ by the skill alone: run it once from this tree, and once from a tree of the same commit
// whose Plugin does not list the skill.
// usage: OPENROUTER_API_KEY=… OFFICE_TREE=<tree that is run> node run.mjs <results> --side with [--times 1] [--from 1]
//        [--only talk,cell] [--together 3] [--model anthropic/claude-sonnet-5.6]
//        OFFICE_TREE=<tree> node run.mjs <results> --report     measures all that stands there anew and lays the sides beside each other
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { closeMeasures, measured } from './measure.mjs'

// Another paper than the one beside this file, by its absolute path: one that is not in the repository.
const { QUESTIONS } = await import(process.env.OFFICE_PAPER ?? './questions.mjs')
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    side: { type: 'string', default: 'with' },
    times: { type: 'string', default: '1' },
    from: { type: 'string', default: '1' },
    only: { type: 'string' },
    together: { type: 'string', default: '3' },
    model: { type: 'string', default: 'anthropic/claude-sonnet-5.6' },
    report: { type: 'boolean', default: false },
  },
})
if (positionals[0] === undefined) throw new Error('name a directory for the results')
const OUT = resolve(positionals[0])
const TREE = resolve(process.env.OFFICE_TREE)
const MINUTES = 25
const sleep = ms => new Promise(done => setTimeout(done, ms))
const key = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
mkdirSync(OUT, { recursive: true })

/** What a run came to, measured from the files it left. */
async function judged(run) {
  const question = QUESTIONS.find(({ id }) => id === run.id)
  const made = join(OUT, run.name, question.makes)
  if (!existsSync(made))
    return { ...run, checks: { 交出了要的文件: false }, troubles: [], faults: [] }
  const bytes = new Uint8Array(readFileSync(made))
  const base = question.base === undefined ? undefined : question.files[question.base]
  const facts = await measured({ bytes, base, meant: question.meant, isNew: question.isNew })
  if (facts.lines === undefined)
    return { ...run, checks: { 打得开: false }, troubles: [], faults: [] }
  const { pictures, troubles, faults, beyond, unseen } = facts
  pictures.forEach((picture, at) =>
    writeFileSync(join(OUT, run.name, `seen-${String(at + 1)}.png`), picture),
  )
  const checks = {
    ...(await question.judge({ ...facts, bytes, reply: run.reply })),
    文件本身没有毛病: troubles.length === 0,
    排版没有量出毛病: faults.length === 0,
    ...(beyond !== undefined && { 没点名的没有动: beyond.length === 0 }),
  }
  return { ...run, checks, troubles, faults, beyond, unseen }
}

async function report() {
  const runs = []
  for (const name of readdirSync(OUT)
    .filter(each => existsSync(join(OUT, each, 'run.json')))
    .sort())
    runs.push(await judged(JSON.parse(readFileSync(join(OUT, name, 'run.json'), 'utf8'))))
  writeFileSync(join(OUT, 'judged.json'), JSON.stringify(runs, null, 1))
  const sides = [...new Set(runs.map(({ side }) => side))]
  const share = ({ checks }) => {
    const all = Object.values(checks)
    return all.filter(Boolean).length / all.length
  }
  const lines = [
    `| 题 | ${sides.map(side => `${side} 逐条 | 美元 | 秒 | 翻了说明书`).join(' | ')} |`,
    `| --- | ${sides.map(() => '--- | --- | --- | ---').join(' | ')} |`,
  ]
  for (const { id } of QUESTIONS) {
    const cells = sides.map(side => {
      const own = runs.filter(run => run.id === id && run.side === side)
      if (own.length === 0) return '— | — | — | —'
      const mean = of => own.reduce((sum, run) => sum + of(run), 0) / own.length
      return `${mean(share).toFixed(2)} | ${mean(({ usd }) => usd).toFixed(2)} | ${Math.round(mean(({ seconds }) => seconds))} | ${own.filter(({ hasRead }) => hasRead).length}/${own.length}`
    })
    lines.push(`| ${id} | ${cells.join(' | ')} |`)
  }
  for (const side of sides) {
    const own = runs.filter(run => run.side === side)
    const sum = of => own.reduce((total, run) => total + of(run), 0)
    lines.push(
      '',
      `${side}：全对 ${own.filter(run => share(run) === 1).length}/${own.length}，逐条 ${(sum(share) / own.length).toFixed(3)}，花费 ${sum(({ usd }) => usd).toFixed(2)} 美元`,
    )
    for (const { id, time, checks, troubles, faults, beyond } of own) {
      const wrong = Object.entries(checks).flatMap(([name, ok]) => (ok ? [] : [name]))
      if (wrong.length > 0)
        lines.push(
          `- ${id} 第 ${time} 遍：${wrong.join('；')}${[...troubles, ...faults, ...(beyond ?? [])]
            .slice(0, 6)
            .map(each => `\n  - ${each}`)
            .join('')}`,
        )
    }
  }
  writeFileSync(join(OUT, 'report.md'), `${lines.join('\n')}\n`)
  console.log(lines.join('\n'))
}

const runsEnded = text => (text.match(/"kind":\s*"run\.terminal"/gu) ?? []).length
/** A turn is over once its run has ended, every call it left in the background is back, and the run that call woke has ended too. */
function isSettled(text) {
  const left = (text.match(/"outcome":\s*"background"/gu) ?? []).length
  const back = new Set([...text.matchAll(/The background call (call-\w+)/gu)].map(([, id]) => id))
  const isLast = text.lastIndexOf('"run.terminal"') > text.lastIndexOf('The background call call-')
  return runsEnded(text) > 0 && back.size >= left && isLast
}
/** The last request was turned away for want of credit, access or service, and none went through after it. */
function isCutOff(text) {
  const last = [...text.matchAll(/"conclusion":"\w+"(?:,"failure":(\{[^{}]*\}))?/gu)].at(-1)
  return /http-(?:40[123]|429|5\d\d)|"upstreamStatus":"(?:40[123]|429|5\d\d)"/u.test(
    last?.[1] ?? '',
  )
}

function lastSaid(text) {
  const entries = JSON.parse(text).body?.entries ?? JSON.parse(text).entries ?? []
  return (
    entries.findLast(({ kind }) => kind === 'message.assistant')?.payload.message.blocks ?? []
  )
    .flatMap(({ kind, text: said }) => (kind === 'text' ? [said] : []))
    .join('\n')
}

async function sitting() {
  if (key === '') throw new Error('OPENROUTER_API_KEY is not set: nothing was run')
  const install = mkdtempSync(join(tmpdir(), 'office-bench-install-'))
  symlinkSync(join(TREE, 'apps/harness-server'), join(install, 'server'))
  symlinkSync(join(TREE, 'apps/cli'), join(install, 'cli'))
  process.env.L_INSTALL = install
  process.env.L_TREE = TREE
  const { deployment } = await import(join(TREE, 'apps/harness-server/tests/journeys/lib.mjs'))
  const D = realpathSync(mkdtempSync(join(tmpdir(), 'office-bench-')))
  const d = deployment(D)
  await d.up({ key, waitMs: 240_000 })
  const home = join(D, 'person')
  const omne = (argv, stdin) =>
    new Promise(done => {
      const child = spawn(process.execPath, [d.cliBin(), ...argv], {
        env: { ...d.env(), OMNE_HOME: home },
        cwd: D,
      })
      let [out, err] = ['', '']
      child.stdout.on('data', chunk => (out += chunk))
      child.stderr.on('data', chunk => (err += chunk))
      child.on('close', status => done({ status, out, err }))
      child.stdin.end(stdin ?? '')
    })
  async function body(argv) {
    for (let tries = 1; ; tries += 1) {
      const { status, out, err } = await omne(argv)
      if (status === 0) return JSON.parse(out).body
      if (tries === 4 || !`${err}${out}`.includes('basis-unavailable'))
        throw new Error(`omne ${argv.join(' ')}: ${err}${out}`)
      await sleep(3_000)
    }
  }
  for (const verb of ['register', 'login']) {
    const done = await omne([verb, '--login-identifier', 'reader'], 'pw-reader-8c1f0a7e\n')
    if (done.status !== 0) throw new Error(`${verb}: ${done.err}`)
  }

  async function sit(question, time) {
    const name = `${question.id}.${values.side}.${String(time)}`
    const root = join(D, 'desk', name)
    mkdirSync(root, { recursive: true })
    for (const [path, content] of Object.entries(question.files))
      writeFileSync(join(root, path), content)
    const own = await body(['workspace', 'register', root])
    const { session } = await body([
      'create-session',
      '--definition',
      'general-purpose',
      '--model',
      values.model,
      '--workspace',
      own.workspace,
      '--instance',
      own.instance,
    ])
    const started = Date.now()
    await body(['send-input', '--session', session, '--text', question.says])
    const history = async () => (await omne(['read-history', '--session', session, '--json'])).out
    let ended = 'done'
    let asked = 0
    while (!isSettled(await history())) {
      if (Date.now() - started > MINUTES * 60_000) {
        ended = 'too long'
        break
      }
      const { items } = await body(['list-cards', '--session', session])
      for (const { card, state } of items) {
        if (state !== undefined && state !== 'pending') continue
        const isGate = JSON.stringify(card).includes('"allow-once"')
        if (!isGate) asked += 1
        await omne([
          'submit-reply',
          '--request',
          card.ref.request.requestId,
          '--card',
          card.ref.cardId,
          '--revision',
          card.revision,
          ...(isGate ? ['--option', 'allow-once'] : ['--text', '你定，拿不准的写明就行。']),
          '--reply-id',
          crypto.randomUUID(),
        ])
      }
      await sleep(4_000)
    }
    const text = await history()
    const into = join(OUT, name)
    mkdirSync(into, { recursive: true })
    writeFileSync(join(into, 'history.json'), text)
    if (existsSync(join(root, question.makes)))
      writeFileSync(join(into, question.makes), readFileSync(join(root, question.makes)))
    // A page is continued only by a question of the same span.
    const range = [
      '--since',
      new Date(started - 60_000).toISOString(),
      '--before',
      new Date(Date.now() + 60_000).toISOString(),
      '--session',
      session,
      '--limit',
      '100',
    ]
    const usage = []
    for (let after = []; after !== undefined;) {
      const page = await body(['list-usage-records', ...range, ...after])
      usage.push(...page.entries)
      after = typeof page.next === 'string' ? ['--after', page.next] : undefined
    }
    const run = {
      name,
      id: question.id,
      side: values.side,
      time,
      model: values.model,
      ended,
      asked,
      seconds: Math.round((Date.now() - started) / 1000),
      usd: usage.reduce((sum, { cost }) => sum + Number(cost?.lexeme ?? 0), 0),
      steps: usage.length,
      hasRead: /Settle before you begin/u.test(text),
      hasLooked: /done Office render/u.test(text),
      left: readdirSync(root, { recursive: true }),
      reply: lastSaid(text),
    }
    // Paid for, but no paper: the seat is free again for the next run.
    const isCut = isCutOff(text)
    writeFileSync(join(into, isCut ? 'cut-off.json' : 'run.json'), JSON.stringify(run, null, 1))
    console.log(
      `${new Date().toISOString().slice(11, 19)} ${name} ${ended} ${String(run.seconds)} 秒 ${run.usd.toFixed(2)} 美元${isCut ? ' 断供，不算' : run.left.includes(question.makes) ? '' : ' 没交出文件'}`,
    )
  }

  const only = values.only?.split(',')
  const seats = []
  for (let time = Number(values.from); time < Number(values.from) + Number(values.times); time += 1)
    for (const question of QUESTIONS)
      if (
        only?.includes(question.id) !== false &&
        !existsSync(join(OUT, `${question.id}.${values.side}.${String(time)}`, 'run.json'))
      )
        seats.push([question, time])
  try {
    await Promise.all(
      Array.from({ length: Number(values.together) }, async () => {
        for (let seat = seats.shift(); seat !== undefined; seat = seats.shift())
          await sit(...seat).catch(error => console.log(`没跑成 ${seat[0].id}：${String(error)}`))
      }),
    )
  } finally {
    const { gone, pid } = await d.down()
    if (!gone) d.forceStop(pid)
  }
}

try {
  await (values.report ? report() : sitting())
} finally {
  await closeMeasures()
}
