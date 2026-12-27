// In the guest: one task put to a real deployment of omne, in the agent a person has who chooses none or, given `hands`,
// in one that has only those. What it is to do comes as JSON on standard input: { words, minutes, model, effort, token,
// meter, script?, hands? }. What came of it is left in ~/bench/run: result.json, history.json, forwarded.jsonl and the
// logs of the server.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const given = JSON.parse(readFileSync(0, 'utf8'))
const BENCH = join(homedir(), 'bench')
const TREE = join(homedir(), 'omne')
const INSTALL = join(BENCH, 'install', readFileSync(join(BENCH, 'head'), 'utf8').trim())
process.env.L_TREE = TREE
process.env.L_INSTALL = join(INSTALL, 'lab')
const { deployment } = await import(join(TREE, 'apps/harness-server/tests/journeys/lib.mjs'))
const { benchDistribution, openSession } = await import(
  join(TREE, '.meta_harness/optimization/authoring/bench/distribution.mjs')
)
const { agentWith } = await import('./hands.mjs')
const sleep = ms => new Promise(done => setTimeout(done, ms))
const dir = join(BENCH, 'run')
mkdirSync(dir, { recursive: true })
// The machine is thrown away after the run, and what is asked is about the home there.
const d = deployment(dir, { home: homedir() })
const result = { stopped: null, model: given.model }
const asked = argv => {
  const done = d.omne(argv)
  let body
  try {
    ;({ body } = JSON.parse(done.stdout))
  } catch {}
  if (done.status !== 0 || body === undefined)
    throw new Error(`omne ${argv[0]}: ${done.stdout.slice(0, 300)}${done.stderr.slice(0, 300)}`)
  return body
}
const ended = () => d.history('task').match(/^#\d+ run\.terminal:.*$/gmu) ?? []
try {
  const script = given.script ?? { steps: [], provider: [{ has: [], lacks: [] }] }
  writeFileSync(d.file('script.json'), JSON.stringify(script).replaceAll('$HOME', homedir()))
  writeFileSync(
    d.file('serve.distribution.json'),
    JSON.stringify(benchDistribution(INSTALL, 1, given.model)),
  )
  const helper = join(INSTALL, 'server/computer-helper/omne.app')
  if (!existsSync(helper)) throw new Error('the deployment has no helper')
  await d.up({
    key: given.token,
    args: [
      '--distribution',
      d.file('serve.distribution.json'),
      '--model-script',
      d.file('script.json'),
    ],
    waitMs: 300_000,
    serveEnv: {
      NODE_OPTIONS: `--import ${join(import.meta.dirname, 'to-meter.mjs')}`,
      BENCH_METER: given.meter,
      BENCH_FORWARDED: d.file('forwarded.jsonl'),
      ...(typeof given.hands === 'object' && {
        BENCH_KEPT: d.file('kept'),
        BENCH_TOOL: `mcp__${given.hands.name}`,
      }),
    },
  })
  const place = asked(['workspace', 'register', homedir()])
  if (given.effort !== undefined)
    asked([
      'setting',
      'set',
      'openrouter',
      'model-reasoning-efforts',
      '--value',
      JSON.stringify({ [given.model]: given.effort }),
    ])
  const definition =
    given.hands &&
    (await agentWith(given.hands, { d, install: INSTALL, model: given.model }).catch(failure => {
      result.faultOf = 'hands'
      throw failure
    }))
  const session = openSession(d, 'task', place, given.model, definition)
  const { revision } = asked(['read-permission-mode', '--session', session])
  asked([
    'change-permission-mode',
    '--session',
    session,
    '--mode',
    'bypass-permissions',
    '--expected-revision',
    String(revision),
  ])
  const began = Date.now()
  d.say('task', given.words)
  result.declined = 0
  while (result.stopped === null) {
    await sleep(2_000)
    if (ended().length > 0) result.stopped = /ended: (\w+)/u.exec(ended().at(-1))?.[1] ?? 'ended'
    // Nobody is here: a card is declined at once, as somebody who does not want to be asked would.
    const cards =
      asked(['list-cards', '--state', 'pending', '--session', session, '--limit', '20']).items ?? []
    for (const { card } of cards) {
      const { request, cardId } = card.ref
      d.omne([
        'submit-reply',
        '--request',
        request.requestId,
        '--card',
        cardId,
        '--revision',
        card.revision,
        '--decline',
      ])
      result.declined += 1
    }
    if (result.stopped === null && (Date.now() - began) / 60_000 >= given.minutes) {
      result.stopped = 'time'
      const run = /^#\d+ run\.started: Run (\S+)/mu.exec(d.history('task'))?.[1]
      d.omne(['cancel-run', '--session', session, '--run', run])
      for (let waited = 0; waited < 40 && ended().length === 0; waited += 1) await sleep(1_500)
    }
  }
  result.seconds = Math.round((Date.now() - began) / 1_000)
  writeFileSync(d.file('history.json'), d.history('task', { json: true }))
} catch (failure) {
  result.fault = String(failure?.stack ?? failure).slice(0, 2_000)
} finally {
  const down = await d.down().catch(() => ({ gone: false, pid: d.pid() }))
  if (down.gone === false) d.forceStop(down.pid)
  writeFileSync(d.file('result.json'), JSON.stringify(result))
}
process.exit(0)
