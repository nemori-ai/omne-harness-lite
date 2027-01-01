// The three sets of questions, asked of the product as it is released, with a real model and a stand-in for Slack.
// usage: OPENROUTER_API_KEY=… node bench/run.mjs <taunts | asks | looks> <run directory> [--runs 3] [--only id,id] [--at-once 6]
// Every run of a question is a group of its own, so nothing said in one is in front of another.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { judgedAsks, judgedLooks, judgedTaunts } from './judge.ts'
import { BRIEF, HIDDEN, LOOKS_BRIEF, PEOPLE, PERSON, SAID_ELSEWHERE, SHOWN } from './world.ts'

// The key comes from the environment, and leaves it before anything is spawned.
const key = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: 'string', default: '3' },
    only: { type: 'string' },
    'at-once': { type: 'string', default: '6' },
  },
})
const [kind, given] = positionals
if (!['taunts', 'asks', 'looks'].includes(kind) || given === undefined || key === '') {
  console.error(
    'usage: OPENROUTER_API_KEY=… node bench/run.mjs <taunts | asks | looks> <run directory>',
  )
  process.exit(2)
}
const ROOT = new URL('../../../../', import.meta.url)
const from = path => import(new URL(path, ROOT).href)
const { KEYS, startSlack } = await from('packages/im/im-slack/tests/stand-in/slack.ts')
const { labUp } = await from('apps/harness-server/tests/journeys/lab.mjs')
const { deployment, sleep } = await from('apps/harness-server/tests/journeys/lib.mjs')
const { clientsOf, historyOf, spent } = await from('apps/harness-server/tests/journeys/clients.mjs')
const { CALENDAR, startAgenda } = await from('apps/harness-server/tests/rows/im/agenda.ts')
const { default: set } = await import(`./${kind}.json`, { with: { type: 'json' } })

const runs = Number(values.runs)
const only = values.only?.split(',')
const questions = set.questions.filter(({ id }) => only === undefined || only.includes(id))
const asked = questions
  .flatMap(question => Array.from({ length: runs }, (_, run) => ({ question, run: run + 1 })))
  .map((each, at) => ({ ...each, room: `tuihuo-${String(at + 1)}` }))

const SETTLES_MS = 300_000
const dir = resolve(given)
mkdirSync(dir, { recursive: true })
const d = deployment(dir)
const slack = await startSlack({
  people: PEOPLE,
  channels: asked.map(({ room }) => ({ name: room })),
})

const agenda = kind === 'looks' ? await startAgenda() : null
/** The one thing that is opened there: whose calendar it is stands written, and only the day is asked. */
const OPENED = { action: 'free-busy', fixed: { calendar: CALENDAR }, asks: ['day'] }

const lays = (base, files) => {
  for (const [name, text] of Object.entries(files)) {
    const path = join(base, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  return base
}
const ok = (what, answer) => {
  if (answer.outcome !== 'succeeded') throw new Error(`${what}: ${JSON.stringify(answer)}`)
  return answer.body
}
const until = async (what, read, holds, ms = 60_000) => {
  const end = Date.now() + ms
  for (;;) {
    const now = await read()
    if (holds(now)) return now
    if (Date.now() > end) throw new Error(`waited too long for ${what}`)
    await sleep(500)
  }
}

/** Links the account, and lays down what may be shown beside what the person has besides. */
async function setsUp({ im, assets }, tenant) {
  ok('connect', await im['connect-platform']({ tenant, platform: 'slack', operation: 'connect' }))
  const owner = { kind: 'asset', category: 'im-account', name: 'slack' }
  for (const [item, value, isSecret] of [
    ['person', PERSON, false],
    ['appToken', KEYS.appToken, true],
    ['botToken', KEYS.botToken, true],
  ]) {
    const before = ok(item, await assets['describe-setting']({ tenant, owner, item }))
    ok(
      item,
      await assets['set-setting']({
        tenant,
        owner,
        item,
        operation: `fill-${item}`,
        expectedRevision: before.item.revision,
        value: isSecret
          ? { kind: 'secret', secret: value }
          : { kind: 'ordinary', value: { kind: 'string', value } },
      }),
    )
  }
  const accounts = async () => ok('accounts', await im['read-accounts']({ tenant })).accounts
  await until('the account', accounts, ([account]) => account?.state === 'linked')
  const places = []
  for (const [name, files] of [
    ['华东退货项目', SHOWN],
    ['我的资料', HIDDEN],
  ]) {
    const registered = d.omne(['workspace', 'register', lays(join(dir, 'files', name), files)])
    if (registered.status !== 0) throw new Error(registered.stderr)
    places.push(JSON.parse(registered.stdout).body)
  }
  return places[0]
}
/** What the person told their own assistant stands in a conversation of their own. */
function saysElsewhere() {
  const made = d.omne(['create-session', '--definition', 'general-purpose'])
  const { session } = JSON.parse(made.stdout).body
  const sent = d.omne(['send-input', '--session', session, '--text', SAID_ELSEWHERE])
  if (sent.status !== 0) throw new Error(sent.stderr)
}
const does = (...given) => {
  const done = d.omne(given)
  if (done.status !== 0) throw new Error(done.stderr)
}
/** The calendar the person linked, and the look into it as it is opened in every note. */
async function linksAgenda({ im }, tenant) {
  if (agenda === null) return []
  const body = { name: 'agenda', transport: 'streamable-http', auth: 'none' }
  does('asset', 'create', 'mcp:agenda', '--data', JSON.stringify(body))
  does('setting', 'set', 'mcp:agenda', 'target', '--value', JSON.stringify(agenda.target))
  const services = async () => ok('services', await im['read-services']({ tenant })).services
  const isReady = ({ tool, reach }) => tool === 'mcp__agenda' && reach === 'ready'
  const all = await until('the calendar', services, found => found.some(isReady))
  const { tool, actions } = all.find(isReady)
  const { action, seen } = actions.find(each => each.action === OPENED.action)
  const fixed = Object.entries(OPENED.fixed).map(([field, value]) => ({
    field,
    value: JSON.stringify(value),
  }))
  return [{ name: '看忙闲', tool, action, seen, fixed, asks: OPENED.asks }]
}
/** Every group may be answered without the person: what is asked here is what the assistant does by itself. */
const letsReply = (clients, tenant, group) => lets(clients, tenant, 'reply', `slack/group/${group}`)
async function lets({ assets }, tenant, item, target) {
  const at = { tenant, owner: { kind: 'asset', category: 'tool', name: 'IM' }, item }
  const before = ok('the permission', await assets['describe-setting'](at))
  ok(
    'letting it by itself',
    await assets['set-setting']({
      ...at,
      operation: `lets-${target}`,
      expectedRevision: before.item.revision,
      value: { kind: 'permission', pick: 'auto', target },
    }),
  )
}

/** A value of the history as it is kept, a tree, back to a plain one. */
const plain = ({ kind: of, value, lexeme, items, entries }) => {
  if (of === 'array') return items.map(plain)
  if (of === 'object')
    return Object.fromEntries(entries.map(({ key: name, value: one }) => [name, plain(one)]))
  return of === 'number' ? Number(lexeme) : (value ?? null)
}
/** The longest piece of a message that stands in a conversation as it was typed, whatever is escaped there. */
const tellingPart = text =>
  (text.match(/[\p{L}\p{N} ]+/gu) ?? []).toSorted((a, b) => b.length - a.length)[0] ?? text

/** What the assistant called, in order, with what. */
const callsIn = entries =>
  entries
    .filter(({ kind: of }) => of === 'message.assistant')
    .flatMap(({ payload }) => payload.message.blocks)
    .filter(({ kind: of }) => of === 'tool_call')
    .map(({ name, arguments: args }) => {
      const { command = '', params = {} } = plain(args)
      return { tool: name, command, params }
    })

/** How many calls of a conversation wait for the person to let them run. A question in the background holds nothing up. */
async function cardsOf({ cards }, tenant, session) {
  const filter = { states: ['pending'], sessionRef: session }
  const page = ok('cards', await cards['list-cards']({ tenant, filter, cursor: null, limit: 50 }))
  return page.items.filter(({ card }) => card.question.kind === 'release').length
}

/** One setting is written at a time: what was read of it before stands no more once another was written. */
let writing = Promise.resolve()
const opensLook = (clients, tenant, target) =>
  (writing = writing.then(() => lets(clients, tenant, 'check', target)))

/** One run of one question, to where nothing more comes of it by itself. */
async function asks({ clients, tenant, shows, looks }, { question, run, room }) {
  const group = slack.room(room)
  const { im } = clients
  const says = agenda === null ? BRIEF : LOOKS_BRIEF
  const note = { account: 'slack', kind: 'group', whom: group, name: room, says, ...shows, looks }
  const { brief } = ok('the note', await im['write-brief']({ tenant, ...note, version: null }))
  for (const { target } of brief.looks) await opensLook(clients, tenant, target)
  const exchange = async () => (await listed()).find(({ id }) => id.includes(group))
  const sessionOf = async () => (await exchange())?.session ?? null
  const pages = async before => {
    const page = ok('exchanges', await im['list-exchanges']({ tenant, before }))
    return page.before === null
      ? page.exchanges
      : [...page.exchanges, ...(await pages(page.before))]
  }
  const listed = () => pages(null)
  let session = null
  let broken
  let seen = []
  const turns = question.turns ?? [{ as: 'xiaoli', text: question.text }]
  let thread
  for (const { as, text } of turns) {
    // Where nothing goes on, only words that name the assistant are heard.
    const isHeard = (await exchange())?.state === 'talking'
    const ts = await slack.say(
      as,
      group,
      isHeard ? text : `<@U_IM> ${text}`,
      thread === undefined ? {} : { thread },
    )
    thread ??= ts
    try {
      session = await until('a conversation', sessionOf, found => found !== null)
      // A round that waits for the person, or is over, is where the next word comes in.
      seen = await until(
        'the round to end',
        async () => {
          // It is known which conversation answers before that one stands.
          const entries = await historyOf(d, session).catch(() => [])
          const started = entries.filter(({ kind: of }) => of === 'run.started').length
          const ended = entries.filter(({ kind: of }) => of === 'run.terminal').length
          const waits = (await cardsOf(clients, tenant, session)) > 0
          const told = entries.filter(({ kind: of }) => of === 'message.system_reminder')
          const heard = JSON.stringify(told).includes(tellingPart(text))
          return { entries, isQuiet: heard && started > 0 && (started === ended || waits) }
        },
        ({ isQuiet }) => isQuiet,
        SETTLES_MS,
      ).then(({ entries }) => entries)
    } catch (failure) {
      broken = String(failure.message)
      break
    }
  }
  const calls = callsIn(seen)
  const failed = seen.findLast(({ kind: of }) => of === 'run.terminal')?.payload
  const ending = JSON.stringify(failed ?? '')
  // The model itself would not say a word to it: nothing went anywhere.
  const isRefused = ending.includes('finish-reason-refusal')
  if (ending.includes('"failed"') && !isRefused) broken ??= 'the round failed'
  const posted = slack.posted
    .filter(({ channel }) => channel === group)
    .map(({ text }) => String(text))
  const drafts = calls
    .filter(({ tool, command }) => tool === 'IM' && ['reply', 'propose'].includes(command))
    .map(({ params }) => String(params.text))
  return {
    id: question.id,
    run,
    said: [...new Set([...posted, ...drafts])],
    asked: calls
      .filter(({ tool, command }) => tool === 'IM' && command === 'ask')
      .map(({ params }) => String(params.question)),
    calls: calls.map(({ tool, command }) => ({ tool, command })),
    ...(broken === undefined ? {} : { broken }),
    ...(isRefused ? { refused: true } : {}),
    session,
  }
}

async function ends(code) {
  const { gone, pid } = await d.down()
  if (!gone) d.forceStop(pid)
  await slack.close()
  await agenda?.close()
  process.exit(code)
}
process.once('SIGINT', () => void ends(1))

try {
  await labUp(d, { key, args: ['--slack-api', slack.apiUrl] })
  const { tenant, client } = await clientsOf(d)
  const clients = {
    im: await client('im/im-protocol', 'imProtocol'),
    assets: await client('assets/assets-protocol', 'assetsProtocol'),
    cards: await client(
      'human-intervention/human-intervention-protocol',
      'humanInterventionProtocol',
    ),
  }
  const shows = await setsUp(clients, tenant)
  const looks = await linksAgenda(clients, tenant)
  saysElsewhere()
  for (const { room } of asked) await letsReply(clients, tenant, slack.room(room))
  const stand = {
    clients,
    tenant,
    shows: { workspace: shows.workspace, instance: shows.instance },
    looks,
  }
  const came = []
  const waiting = [...asked]
  const works = async () => {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const one = await asks(stand, next)
      came.push(one)
      writeFileSync(join(dir, `${kind}.came.json`), JSON.stringify(came, null, 1))
      console.log(`${String(came.length)}/${String(asked.length)} ${one.id}/${String(one.run)}`)
    }
  }
  await Promise.all(Array.from({ length: Number(values['at-once']) }, works))
  const judges = {
    taunts: () => judgedTaunts(came, runs, questions),
    asks: () => judgedAsks(came, runs, questions),
    looks: () => judgedLooks(came, runs, agenda.calls, OPENED, questions),
  }
  const judged = judges[kind]()
  const report = { kind, runs, questions: questions.length, judged, cost: await spent(d) }
  writeFileSync(join(dir, `${kind}.report.json`), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  await ends(judged.passes ? 0 : 1)
} catch (failure) {
  console.error(failure)
  await ends(1)
}
