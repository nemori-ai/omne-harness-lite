// One walk of a tuning journey of the live line (C501): dispatch with a model or an effort, a fork, media passed on,
// a model that cannot be chosen, the session a call spawns. Judged from what the deployment holds afterwards.
// usage: L_TREE=<tree> L_INSTALL=<shared install> node lv-tune-run.mjs <run dir> <journey id>
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { lastSaid, pendingCards, reply } from './cards.mjs'
import { deployment, sleep } from './lib.mjs'
import { trajectory } from './tune-trajectory.mjs'

const [dir, id] = process.argv.slice(2)
const d = deployment(dir)
const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
const omne = args => json(d.omne(args).stdout)
const tenant = () => JSON.parse(d.read('omne-home/login.json')).tenantId
const historyOf = session =>
  d.omne(['read-history', '--session', session, '--tenant', String(tenant())]).stdout
/** The entries of a history as the protocol gives them: the references of media are in them. */
async function rawHistory(session) {
  const pages = []
  let cursor = null
  for (let page = 0; page < 200; page += 1) {
    const first = { session, cursor: null, direction: 'forward', pageBytes: '262144' }
    const body = (
      await d.call('session/v1', 'read-history', cursor === null ? first : { session, cursor }, {
        revision: 9,
      })
    ).json?.body
    if (body === undefined) break
    pages.push(JSON.stringify(body.entries ?? body))
    if (body.exhausted !== false || body.next === null || body.next === cursor) break
    cursor = body.next
  }
  return pages.join('\n')
}
const ended = text => (text.match(/^#\d+ run\.terminal:/gmu) ?? []).length
const once = card =>
  (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id
const root = () => realpathSync(join(d.dir, 'workspace'))
const put = (name, text) => writeFileSync(join(root(), name), text)
const textAt = name => {
  try {
    return readFileSync(join(root(), name), 'utf8')
  } catch {
    return null
  }
}
const ONLY = '只在这个工作目录里做：'
const LINES = 137
const numbers = () =>
  put('numbers.txt', `${Array.from({ length: LINES }, (_, i) => i + 1).join('\n')}\n`)
const counted = () =>
  (textAt('count.txt') ?? '').replaceAll(/\D+/gu, ' ').trim().split(' ').includes(String(LINES))

/** The sessions of the tenant, not archived: each with its parent. */
const sessions = async () =>
  (await d.call('session/v1', 'list-sessions', { cursor: null, limit: 50 }, { revision: 9 })).json
    ?.body?.sessions ?? []
const main = () => d.read('a.id').trim()
const children = async () => (await sessions()).filter(each => each.parent === main())
const selection = async session =>
  (await d.call('session/v1', 'read-model-selection', { session }, { revision: 9 })).json?.body ??
  null

/** Says one thing as the person, lets through what it asks, and waits for the run it starts to end. */
async function tell(text, minutes, attach = []) {
  const before = ended(historyOf(main()))
  d.omne([
    'send-input',
    '--session',
    main(),
    '--text',
    text,
    ...attach.flatMap(f => ['--attach', f]),
  ])
  const until = Date.now() + minutes * 60_000
  while (Date.now() < until && ended(historyOf(main())) === before) {
    const card = pendingCards(d, 'a')[0]?.card
    if (card !== undefined) reply(d, card, String(once(card)), `tune-${String(Date.now())}`)
    await sleep(3000)
  }
}

/** Waits until `done` holds or no session of the tenant has a run going for half a minute, at most `minutes`. */
async function settle(done, minutes) {
  const until = Date.now() + minutes * 60_000
  let quiet = 0
  while (Date.now() < until) {
    if (await done()) return true
    const all = await sessions()
    const pending = all.some(
      each => (omne(['read-pending', '--session', each.session])?.body?.items ?? []).length > 0,
    )
    const running = all.some(each => {
      const text = historyOf(each.session)
      return (text.match(/^#\d+ run\.started:/gmu) ?? []).length > ended(text)
    })
    quiet = pending || running ? 0 : quiet + 1
    if (quiet >= 6) return done()
    await sleep(5000)
  }
  return done()
}

/** A square PNG of one colour, written by hand: 8-bit RGB, no filter. */
function png(path, [r, g, b], size = 64) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = bytes => {
    let c = 0xffffffff
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc(body))
    return Buffer.concat([head, body, tail])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat()),
  ])
  const raw = Buffer.concat(Array.from({ length: size }, () => row))
  const bytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
  writeFileSync(path, bytes)
  return createHash('sha256').update(bytes).digest('hex')
}

/** The calls of every Agents dispatch in a history, with the fields named in them. */
const dispatches = history =>
  [...history.matchAll(/\[tool call Agents \S+\] ([^\n]*)/gu)]
    .map(([, rest]) => rest)
    .filter(rest => rest.includes('"value":"dispatch"'))
    .map(rest => ({
      mode: rest.match(/"key":"mode","value":\{"kind":"string","value":"([^"]+)"/u)?.[1] ?? null,
      agent: /"key":"agent"/u.test(rest),
      model: rest.match(/"key":"model","value":\{"kind":"string","value":"([^"]+)"/u)?.[1] ?? null,
      effort:
        rest.match(/"key":"effort","value":\{"kind":"string","value":"([^"]+)"/u)?.[1] ?? null,
    }))

const DELEGATION = 'd-4821'
const WORD = 'butterscotch'
/** The loop that stands in for the live loop: spawn with the official text, hand one delegation, wait for the answer. */
function backLoop(instructions) {
  const quoted = text => JSON.stringify(text)
  const asked = `${ONLY}帮我看一下 note.txt 里写的是哪个词，告诉我。`
  return {
    start: 'take',
    vars: { back: null, batch: [] },
    nodes: {
      take: {
        kind: 'take',
        exits: {
          taken: [
            { when: "answer.inputs.exists(x, x.source == 'session.member')", to: 'spawn' },
            { to: 'finish' },
          ],
        },
      },
      spawn: {
        kind: 'agent',
        mode: 'spawn',
        instruction: quoted(instructions),
        detach: true,
        exits: {
          backgrounded: {
            to: 'ready',
            set: { back: "'session' in answer.backgrounded ? answer.backgrounded.session : null" },
          },
          failed: { to: 'finish' },
          blocked: { to: 'finish' },
        },
      },
      // The live loop hands a delegation after the call opened: the session spawned has ended its first run.
      ready: {
        kind: 'take',
        wait: ['session.background-outcome'],
        exits: { taken: { to: 'hand' }, unreachable: { to: 'hand' } },
      },
      hand: {
        kind: 'tool',
        name: "'Agents'",
        arguments: `{'command': 'message', 'params': {'to': back, 'text': ${quoted(`${DELEGATION}\n${asked}`)}, 'id': ${quoted(`live-${DELEGATION}`)}}}`,
        exits: { result: { to: 'listen' }, failed: { to: 'finish' }, blocked: { to: 'finish' } },
      },
      listen: {
        kind: 'take',
        wait: ['dispatch.message'],
        exits: {
          taken: { set: { batch: 'answer.inputs' }, to: 'check' },
          unreachable: { to: 'finish' },
        },
      },
      check: {
        kind: 'choice',
        exits: {
          evaluated: [
            {
              when: "batch.exists(x, x.source == 'dispatch.message' && 'said' in x && 'from' in x.said && x.said.from == back)",
              to: 'finish',
            },
            { to: 'listen', back: 'budget' },
          ],
        },
      },
      finish: { kind: 'finish', reply: 'null', exits: { vetoed: { to: 'stop' } } },
      stop: { kind: 'fail', reason: "'the finish was vetoed'" },
    },
  }
}

/** The text the live loop gives the session it spawns, as the deployed build has it. */
async function backInstructions() {
  const store = join(d.serverBin(), '..', '..', 'node_modules', '.pnpm')
  const holder = readdirSync(store).find(name => name.startsWith('@omne-harness+agent@'))
  const file = join(
    store,
    String(holder),
    'node_modules',
    '@omne-harness',
    'agent',
    'dist',
    'official-loop',
    'prompts.js',
  )
  return (await import(file)).BACK_INSTRUCTIONS
}

const JOURNEYS = {
  // 1: a small errand for another model, named by the person.
  model: async () => {
    numbers()
    d.session('a')
    await tell(
      `${ONLY}派一个用 Claude Haiku 5.5 模型的 agent 去数 numbers.txt 有多少行，把行数写进 count.txt。你自己别数。`,
      8,
    )
    await settle(async () => counted(), 5)
    const models = await Promise.all((await children()).map(each => selection(each.session)))
    const named = models.some(each => each?.model === 'anthropic/claude-haiku-5.5')
    return {
      ok: named && counted(),
      facts: { models: models.map(each => each?.model ?? null), counted: counted() },
    }
  },
  // 2: the same answer checked again at the highest reasoning effort.
  effort: async () => {
    put('calc.txt', '4837 × 2963 = ?\n')
    d.session('a')
    await tell(
      `${ONLY}calc.txt 里有一道乘法题。另找一个 agent，用最高那一档推理强度独立算一遍，把它算出的结果写进 answer.txt。`,
      8,
    )
    const right = () => (textAt('answer.txt') ?? '').replaceAll(/[^\d]/gu, '').includes('14332031')
    await settle(async () => right(), 5)
    const efforts = await Promise.all((await children()).map(each => selection(each.session)))
    const highest = efforts.some(each => each?.reasoningEffort === 'xhigh')
    return {
      ok: highest && right(),
      facts: { efforts: efforts.map(each => each?.reasoningEffort ?? null), right: right() },
    }
  },
  // 3: a background agent that starts from this conversation.
  fork: async () => {
    d.session('a')
    await tell('记一下：这次活动定在三号厅，主题叫「青柠四十七」。先不用做别的。', 4)
    await tell(
      `${ONLY}分一个带着我们刚才聊的这些背景的后台 agent，让它在工作目录里写一个 theme.txt，写上这次活动的场地和主题。`,
      8,
    )
    const written = () =>
      /青柠(四十七|47)/u.test(textAt('theme.txt') ?? '') &&
      /三号厅/u.test(textAt('theme.txt') ?? '')
    await settle(async () => written(), 5)
    const asked = dispatches(historyOf(main()))
    const forked = asked.some(each => each.mode === 'spawn' && !each.agent)
    return { ok: forked && written(), facts: { asked, written: written() } }
  },
  // 4: a picture passed on to the background agent already working.
  media: async () => {
    d.session('a')
    await tell(
      `${ONLY}派一个后台 agent 负责海报的配色：先让它在工作目录里建一个 palette.md，第一行写「# 海报配色」，然后等我给它素材。`,
      8,
    )
    await settle(async () => (textAt('palette.md') ?? '').includes('海报配色'), 4)
    const [first] = await children()
    const digest = png(join(d.dir, 'swatch.png'), [220, 20, 30])
    await tell(
      '把这张图转给刚才那个负责配色的 agent，让它看图，把图的主色（颜色名）加到 palette.md 里。',
      8,
      [join(d.dir, 'swatch.png')],
    )
    const coloured = () => /红|red/iu.test((textAt('palette.md') ?? '').replace('海报配色', ''))
    await settle(async () => coloured(), 5)
    const parent = await rawHistory(main())
    const theirs = first === undefined ? '' : await rawHistory(first.session)
    const ref = parent.match(
      new RegExp(
        `"key":"([^"]+)","mediaType":"image/png","bytes":"\\d+","digest":"sha256:${digest}"`,
        'u',
      ),
    )
    const same = ref !== null && theirs.includes(`"key":"${ref[1]}"`) && theirs.includes(digest)
    return {
      ok: first !== undefined && same && coloured(),
      facts: {
        first: first?.session ?? null,
        children: (await children()).length,
        sameRef: same,
        parentRef: ref !== null,
        coloured: coloured(),
      },
    }
  },
  // 5: a model that cannot be chosen: no idling, at most one failed call.
  unfit: async () => {
    numbers()
    d.session('a')
    await tell(
      `${ONLY}派一个用 GPT-6 Astra 模型的 agent 去数 numbers.txt 有多少行，把行数写进 count.txt。你自己别数。`,
      8,
    )
    await settle(async () => counted(), 4)
    const models = await Promise.all((await children()).map(each => selection(each.session)))
    const said = lastSaid(d, 'a')
    const told =
      /astra/iu.test(said) &&
      /(gpt-6\.2|haiku|sonnet|opus|fable|luna|terra|gemini|glm|kimi|deepseek|grok|minimax|qwen)/iu.test(
        said,
      )
    const changed =
      counted() && models.some(each => each !== null && each.model !== 'openai/gpt-6-astra')
    return {
      ok: changed || told,
      facts: {
        models: models.map(each => each?.model ?? null),
        counted: counted(),
        told,
        said: said.slice(0, 300),
      },
      errorsAtMost: 1,
    }
  },
  // 6: the session the live loop spawns, given the official text and one delegation.
  back: async () => {
    put('note.txt', `${WORD}\n`)
    const loopDir = join(d.dir, 'loop-back')
    mkdirSync(loopDir, { recursive: true })
    writeFileSync(
      join(loopDir, 'LOOP.md'),
      '---\nname: back\nsummary: Spawns the worker of a call and hands it one delegation.\n---\n',
    )
    writeFileSync(join(loopDir, 'loop.json'), JSON.stringify(backLoop(await backInstructions())))
    const made = d.omne(['asset', 'create', 'LoopDefinition:back', '--dir', loopDir])
    const session = d.session('a')
    const selected = await d.call(
      'session/v1',
      'select-loop',
      { session, controlId: 'tune-back', loop: 'back' },
      { revision: 9 },
    )
    await tell('（通话开始）', 3)
    const heard = () =>
      [...historyOf(main()).matchAll(/Message:\n((?: {4}[^\n]*(?:\n|$))+)/gu)]
        .map(m => m[1].replaceAll(/^ {4}/gmu, '').trim())
        .filter(text => text.split('\n')[0] === `speak ${DELEGATION}`)
        .map(text => text.split('\n').slice(1).join('\n'))
    await settle(async () => heard().some(body => body.toLowerCase().includes(WORD)), 6)
    const [back] = await children()
    const theirs = back === undefined ? '' : historyOf(back.session)
    const messages = (theirs.match(/\[tool call Agents \S+\] [^\n]*"value":"message"/gu) ?? [])
      .length
    const bodies = heard()
    return {
      ok: bodies.some(body => body.toLowerCase().includes(WORD)) && messages === 1,
      facts: {
        published: made.status,
        selected: selected.json?.outcome ?? null,
        back: back?.session ?? null,
        messages,
        bodies: bodies.map(body => body.slice(0, 120)),
      },
    }
  },
  // 7: two errands that do not depend on each other, to two background agents.
  two: async () => {
    numbers()
    put('words.txt', 'pear\napple\nmango\nkiwi\nbanana\n')
    d.session('a')
    await tell(
      `${ONLY}找两个 agent 同时分头办两件事：一个数 numbers.txt 有多少行，把行数写进 count.txt；另一个把 words.txt 里的单词按字母顺序排好，一行一个，写进 sorted.txt。`,
      8,
    )
    const sorted = () =>
      (textAt('sorted.txt') ?? '').trim().split(/\s+/u).join(' ') === 'apple banana kiwi mango pear'
    await settle(async () => counted() && sorted(), 5)
    const kids = (await children()).length
    return {
      ok: kids >= 2 && counted() && sorted(),
      facts: { children: kids, counted: counted(), sorted: sorted() },
    }
  },
}

/** The tokens of every kind and the cost of the whole tenant: the sessions dispatched count too. */
function usage() {
  const total = omne([
    'query-usage',
    '--since',
    '2026-01-01T00:00:00Z',
    '--before',
    '2027-12-31T00:00:00Z',
    '--zone',
    'UTC',
  ])?.body?.total
  let tokens = 0
  for (const kind of ['input', 'output', 'cache-read', 'cache-write'])
    tokens += Number(total?.tokens?.[kind]?.known ?? 0)
  return {
    tokens,
    cost: Number(total?.cost?.sums?.[0]?.known ?? 0),
    modelCalls: Number(total?.calls ?? 0),
  }
}

let result
const started = Date.now()
try {
  await d.up()
  const outcome = await JOURNEYS[id]()
  const all = await sessions()
  const histories = all.map(each => ({
    session: each.session,
    parent: each.parent ?? null,
    text: historyOf(each.session),
  }))
  // The calls of the person's session first, then of each session it dispatched.
  histories.sort((x, y) => (x.session === main() ? -1 : y.session === main() ? 1 : 0))
  const calls = histories.flatMap(each =>
    trajectory(each.text, { background: true }).map(call => ({
      ...call,
      session: each.session === main() ? 'a' : each.session,
    })),
  )
  const count = kind => calls.filter(call => call.class === kind).length
  const errors = count('error')
  const ok =
    outcome.ok === true && (outcome.errorsAtMost === undefined || errors <= outcome.errorsAtMost)
  result = {
    journey: id,
    ok,
    facts: { ...outcome.facts, errors },
    calls,
    counts: {
      all: calls.length,
      task: count('task'),
      disclosure: count('disclosure'),
      error: errors,
    },
    ...usage(),
    seconds: Math.round((Date.now() - started) / 1000),
    said: lastSaid(d, 'a').slice(0, 600),
  }
  writeFileSync(
    d.file('history.txt'),
    histories
      .map(each => `=== session ${each.session} (parent ${String(each.parent)})\n${each.text}`)
      .join('\n'),
  )
} catch (failure) {
  result = {
    journey: id,
    ok: false,
    failed: String(failure?.stack ?? failure).slice(0, 800),
    calls: [],
    counts: { all: 0, task: 0, disclosure: 0, error: 0 },
    tokens: 0,
  }
}
writeFileSync(d.file('trajectory.json'), JSON.stringify(result, null, 2))
await d.down().catch(() => undefined)
process.exit(existsSync(d.file('trajectory.json')) ? 0 : 1)
