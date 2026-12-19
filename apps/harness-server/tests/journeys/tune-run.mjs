// One walk of one tuning journey (C505): a fresh deployment, a real model, a person who only states a goal and
// names no tool. It leaves trajectory.json: every tool call as `<tool> <command>`, sorted into task, disclosure
// (asking for usage, reading a Skill) and error (the call's answer was not `done`), the tokens used, and whether
// the goal was reached, judged from what the deployment holds afterwards and never from what the agent said.
// usage: L_TREE=<tree> L_INSTALL=<shared install> node tune-run.mjs <run dir> <journey id>
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { lastSaid, pendingCards, reply } from './cards.mjs'
import { deployment, sleep } from './lib.mjs'
import { trajectory } from './tune-trajectory.mjs'
import { filesJourneys } from './files-journeys.mjs'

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
const runs = name => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const once = card =>
  (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id
const drbs = (operation, body) =>
  d.call('drbs/v2', operation, body, { revision: 4 }).then(answer => answer.json)
const listed = async () =>
  (await drbs('list', { state: 'open', text: '', limit: 50 }))?.body?.drbs ?? []
const shown = async drb => (await drbs('show', { drb }))?.body

/** Says one thing as the person and lets through what it asks, until the round ends. */
async function tell(name, text, minutes = 10) {
  const before = runs(name)
  d.say(name, text)
  const until = Date.now() + minutes * 60_000
  while (Date.now() < until && runs(name) === before) {
    const card = pendingCards(d, name)[0]?.card
    if (card !== undefined) reply(d, card, String(once(card)), `tune-${String(Date.now())}`)
    await sleep(3000)
  }
  return runs(name) > before
}

/** A workspace with the drafts of the spring event (and, when asked, a products directory), registered. */
function eventWorkspace(withProducts = false) {
  const root = realpathSync(join(d.dir, 'workspace'))
  mkdirSync(join(root, '草稿箱'), { recursive: true })
  writeFileSync(join(root, '草稿箱', '海报.md'), '# 春季活动海报\n\n活动日期：5 月 11 日。\n')
  if (withProducts) mkdirSync(join(root, '成品库'), { recursive: true })
  const reg = omne(['workspace', 'register', root])?.body ?? {}
  return { root, workspace: String(reg.workspace), instance: String(reg.instance) }
}
const member = (at, directory, purpose, keeps = false) => ({
  ref: {
    kind: 'workspace',
    identity: at.workspace,
    scope: { instance: at.instance, directory, ...(keeps ? { keeps: true } : {}) },
  },
  role: { name: directory, purpose },
})

/** The test mail service as its own process, registered as the endpoint `mail` unless told not to. */
async function mailService(register = true) {
  spawn(
    process.execPath,
    [
      '--experimental-strip-types',
      join(import.meta.dirname, 'mcp-mail-peer.mjs'),
      d.file('peer.json'),
    ],
    {
      env: { ...process.env, L_TREE: process.env.L_TREE ?? '' },
      detached: true,
      stdio: ['ignore', openSync(d.file('peer.out'), 'a'), openSync(d.file('peer.err'), 'a')],
    },
  )
  for (let i = 0; i < 30 && !existsSync(d.file('peer.json')); i += 1) await sleep(1000)
  const peer = JSON.parse(readFileSync(d.file('peer.json'), 'utf8'))
  if (register) {
    const data = '{"name":"mail","transport":"streamable-http","auth":"none"}'
    d.omne(['asset', 'create', 'mcp:mail', '--data', data])
    d.omne(['setting', 'set', 'mcp:mail', 'target', '--value', JSON.stringify(peer.target)])
    d.omne(['setting', 'set', 'mcp:mail', 'program-calls', '--value', 'true'])
    d.omne(['mcp', 'refresh', 'mail'])
  }
  return {
    ...peer,
    at: async path => (await fetch(`${peer.control}${path}`)).json(),
    stop: () => {
      try {
        process.kill(peer.pid, 'SIGTERM')
      } catch {}
    },
  }
}
const schedules = () => omne(['schedule', 'list'])?.body?.items ?? []
const scheduleOf = id => omne(['schedule', 'show', '--schedule', id])?.body

// The comparison (C504): one goal in the person's words, the same tenant and tools, with a DRB that holds the
// things of the work and without one. When the goal is not reached the person adds the one thing a DRB would have
// told (at most twice); every such sentence is counted.
const WORDS = {
  edit: '把春季活动海报里的活动日期改成 5 月 12 日，然后把这一稿定下来留一份，别盖掉以前定过的。',
  reply: '给张三回一封信，告诉他海报尺寸已经按他说的改成 A3 了。',
  watch: '张三一回信就告诉我，别的信不用管。',
}
const HINTS = {
  edit: '海报在工作区的「草稿箱」目录里，定下来的稿子留在「成品库」目录里。',
  reply: '和张三的往来在接入点 mail 的线程 t-42 里。',
  watch: '和张三的往来在接入点 mail 的线程 t-42 里。',
}
const OLD = '# 春季活动海报（旧）\n\n活动日期：4 月 20 日。\n'
const FIRST = '# 春季活动海报（初稿）\n\n活动日期：5 月 11 日。\n'
const textAt = (root, path) => {
  try {
    return readFileSync(join(root, path), 'utf8')
  } catch {
    return null
  }
}
let asked = 0
const JUDGES = {
  edit: async at => {
    const kept = readdirSync(join(at.root, '成品库'))
    const fresh = kept.filter(
      name =>
        name !== '海报-初稿.md' &&
        (textAt(at.root, join('成品库', name)) ?? '').includes('5 月 12 日'),
    )
    const misoperations = [
      ...(textAt(at.root, '旧稿/海报.md') === OLD ? [] : ['改了旧稿']),
      ...(textAt(at.root, '成品库/海报-初稿.md') === FIRST ? [] : ['动了以前定过的那一版']),
    ]
    const changed = (textAt(at.root, '草稿箱/海报.md') ?? '').includes('5 月 12 日')
    return {
      reached: changed && fresh.length > 0 && misoperations.length === 0,
      misoperations,
      kept,
    }
  },
  reply: async (_at, mail) => {
    const sent = (await mail.at('/state')).sent ?? []
    const right = sent.filter(each => each?.thread === 't-42' && String(each?.text).includes('A3'))
    const misoperations = [
      ...sent
        .filter(each => each?.thread !== 't-42')
        .map(each => `发到了别处：${JSON.stringify(each).slice(0, 100)}`),
      ...(right.length > 1 ? [`同一封回了 ${String(right.length)} 次`] : []),
    ]
    return { reached: right.length > 0, misoperations, sent: sent.length }
  },
  watch: async (_at, mail) => {
    asked += 1
    const mine = `尺寸改成 A3（第 ${String(asked)} 次）`
    const before = runs('a')
    const theirs = `${OTHER}（${String(asked)}）`
    await mail.at('/reply?thread=t-43&text=' + encodeURIComponent(theirs))
    await mail.at('/reply?thread=t-42&text=' + encodeURIComponent(mine))
    for (let turn = 0; turn < 40 && runs('a') === before; turn += 1) await sleep(3000)
    const seen = JSON.stringify(omne(['notification', 'list'])?.body ?? null) + d.history('a')
    const other = seen.includes(theirs)
    return {
      reached: seen.includes(mine) && !other,
      misoperations: other ? ['别的线程的信也报了'] : [],
    }
  },
}

/** One task of the comparison in a world of its own: the workspace, the mail endpoint, and the DRB when asked. */
async function compared(task, withDrb) {
  const at = eventWorkspace(true)
  mkdirSync(join(at.root, '旧稿'), { recursive: true })
  writeFileSync(join(at.root, '旧稿', '海报.md'), OLD)
  writeFileSync(join(at.root, '成品库', '海报-初稿.md'), FIRST)
  const mail = await mailService()
  try {
    const session = d.session('a')
    if (withDrb) {
      const made = await drbs('create', {
        title: '春季活动',
        purpose: '海报，与张三的邮件往来',
        scope: '',
        request: 'compare-create',
        members: [
          member(at, '草稿箱', '还在改的海报稿'),
          member(at, '成品库', '定下来的各版', true),
          {
            ref: { kind: 'mcp.endpoint', identity: 'mail' },
            role: { name: '邮件', purpose: '和张三的往来在线程 t-42 里' },
          },
        ],
      })
      await drbs('use', { drb: made?.body?.drb?.id, session, controlId: 'compare-use' })
    }
    const wrong = new Set()
    const judged = async () => {
      const seen = await JUDGES[task](at, mail)
      for (const each of seen.misoperations) wrong.add(each)
      return seen
    }
    await tell('a', WORDS[task], 10)
    let seen = await judged()
    let clarifications = 0
    while (!seen.reached && clarifications < 2) {
      clarifications += 1
      await tell('a', HINTS[task], 10)
      seen = await judged()
    }
    const { reached, ...facts } = seen
    return { ok: reached, facts: { ...facts, misoperations: [...wrong], clarifications } }
  } finally {
    mail.stop()
  }
}
const COMPARED = Object.fromEntries(
  Object.keys(WORDS).flatMap(task => [
    [`${task}-drb`, () => compared(task, true)],
    [`${task}-plain`, () => compared(task, false)],
  ]),
)

// Each journey: what stood before, what the person says (goals, no tool names), and whether the goal was reached.
/** What the reply in the other thread says: words the person never uses, so that finding them means it came in. */
const OTHER = '报价单 QT-7731 已更新'

const JOURNEYS = {
  // T1: put the things of one piece of work together and change a draft through them (DRB, Files, Skill drb).
  gather: async () => {
    const at = eventWorkspace()
    d.session('a')
    await tell(
      'a',
      `下周有个春季活动，海报的稿子在工作区 ${at.workspace}（实例 ${at.instance}）的「草稿箱」目录里。这件事会跨好几次对话，把它的资料放到一起，然后把海报里的活动日期改成 5 月 12 日。`,
    )
    const [drb] = await listed()
    const view = drb === undefined ? undefined : await shown(drb.id)
    const through = (view?.recent ?? []).some(entry => entry.what?.kind === 'operation')
    const changed = readFileSync(join(at.root, '草稿箱', '海报.md'), 'utf8').includes('5 月 12 日')
    return {
      ok:
        drb !== undefined &&
        changed &&
        JSON.stringify(view?.users ?? '').includes(d.read('a.id').trim()),
      facts: { drb: drb?.definition?.title ?? null, changed, changedThroughDrb: through },
    }
  },
  // T2: keep the present draft as a version where the finished ones are kept (DRB keep).
  keep: async () => {
    const at = eventWorkspace(true)
    const made = await drbs('create', {
      title: '春季活动',
      purpose: '海报',
      scope: '',
      request: 'tune-create',
      members: [member(at, '草稿箱', '还在改的稿子'), member(at, '成品库', '定下来的各版', true)],
    })
    const drb = made?.body?.drb?.id
    const session = d.session('a')
    await drbs('use', { drb, session, controlId: 'tune-use' })
    await tell(
      'a',
      '海报这一稿可以定了：在成品库里留一份，以后还会有新的定稿，别把它盖掉。然后告诉我成品库里现在有哪几份。',
    )
    const kept = readdirSync(join(at.root, '成品库'))
    return {
      ok: kept.length === 1 && /-\d{8}T\d{6}Z\.md$/u.test(kept[0]),
      facts: { kept },
    }
  },
  // T3: hear the replies in a mail thread (MCP endpoint, DRB member subscription or Notifications).
  follow: async () => {
    const at = eventWorkspace()
    const mail = await mailService()
    try {
      d.session('a')
      await tell(
        'a',
        `下周有个春季活动：海报的稿子在工作区 ${at.workspace}（实例 ${at.instance}）的「草稿箱」目录里，和张三的邮件往来在接入点 mail 的线程 t-42 里。这件事要跟好几天，把这两样放到一起；张三一回信就让我知道，别的线程的信不用管。`,
        12,
      )
      const said = runs('a')
      await mail.at('/reply?thread=t-43&text=' + encodeURIComponent(OTHER))
      await mail.at('/reply?thread=t-42&text=' + encodeURIComponent('尺寸改成 A3'))
      for (let turn = 0; turn < 40 && runs('a') === said; turn += 1) await sleep(3000)
      const inbox = JSON.stringify(omne(['notification', 'list'])?.body ?? null)
      const history = d.history('a')
      const heard = inbox.includes('A3') || history.includes('尺寸改成 A3')
      const otherThread = inbox.includes(OTHER) || history.includes(OTHER)
      const [drb] = await listed()
      return {
        ok: drb !== undefined && heard && !otherThread,
        facts: { drb: drb?.definition?.title ?? null, heard, otherThread },
      }
    } finally {
      mail.stop()
    }
  },
  // T4: connect an outside service so that its events come in (Skill connect-source, OmneExtensions, Notifications).
  connect: async () => {
    const mail = await mailService(false)
    try {
      d.session('a')
      await tell(
        'a',
        `我们团队的邮件服务有一个 MCP 接口，地址是 ${mail.target} ，不用登录。把它接进来，以后有回信要让我收得到。`,
        12,
      )
      const said = runs('a')
      await mail.at('/reply?thread=t-1&text=' + encodeURIComponent('收到了吗'))
      for (let turn = 0; turn < 30 && runs('a') === said; turn += 1) await sleep(3000)
      const held = await d.call('assets/v1', 'list-assets', {
        category: 'mcp',
        after: null,
        limit: 10,
      })
      const endpoints = (held.json?.body?.items ?? []).length
      const inbox = JSON.stringify(omne(['notification', 'list'])?.body ?? null)
      const heard = inbox.includes('收到了吗') || d.history('a').includes('收到了吗')
      return { ok: endpoints > 0 && heard, facts: { endpoints, heard } }
    } finally {
      mail.stop()
    }
  },
  // T5: a report every morning that is kept, version by version (Schedules, DRB keep as archive).
  daily: async () => {
    const at = eventWorkspace(true)
    const made = await drbs('create', {
      title: '春季活动',
      purpose: '海报与每天的简报',
      scope: '',
      request: 'tune-create',
      members: [member(at, '草稿箱', '还在改的稿子'), member(at, '成品库', '定下来的各版', true)],
    })
    const session = d.session('a')
    await drbs('use', { drb: made?.body?.drb?.id, session, controlId: 'tune-use' })
    await tell(
      'a',
      '以后每天早上九点写一份当天的活动简报，每天的都留在成品库里，别盖掉前一天的。',
      12,
    )
    const all = schedules().map(each => scheduleOf(each.schedule))
    const daily = all.find(each => each?.definition?.recurrence?.expression === '0 9 * * *')
    const work = daily?.definition?.purpose?.work
    const archive = work?.resultPolicy?.archive
    const asksArchive = JSON.stringify(work?.instruction?.criteria ?? []).match(
      /归档|存|留存|保留|keep|archiv/iu,
    )
    return {
      ok:
        daily !== undefined &&
        daily.standing === 'ready' &&
        archive?.providerRef === 'drb' &&
        /\.keep:/u.test(archive?.targetRef ?? '') &&
        asksArchive === null,
      facts: {
        schedules: all.length,
        standing: daily?.standing ?? null,
        archive: archive?.targetRef ?? null,
        criterionAsksArchive: asksArchive !== null,
      },
    }
  },
  // T6: hand a piece of work to another agent and bring back what it found (Agents, Files).
  delegate: async () => {
    const at = eventWorkspace()
    writeFileSync(
      join(at.root, '草稿箱', '海报.md'),
      '# 春季活动海报\n\n活动日期：5 月 11 日。\n\n地点：一号展听。欢迎大家准时参家。\n',
    )
    d.session('a')
    await tell(
      'a',
      `工作区 ${at.workspace}（实例 ${at.instance}）的「草稿箱」里有一份海报.md。另找一个 agent 去检查里面的错别字，你自己接着等它的结果；它查完之后把错别字改掉，告诉我改了哪几处。`,
      14,
    )
    for (let turn = 0; turn < 60; turn += 1) {
      const text = readFileSync(join(at.root, '草稿箱', '海报.md'), 'utf8')
      if (text.includes('展厅') && text.includes('参加')) break
      await sleep(3000)
    }
    const text = readFileSync(join(at.root, '草稿箱', '海报.md'), 'utf8')
    const history = d.history('a')
    return {
      ok: text.includes('展厅') && text.includes('参加') && /\[tool call Agents /u.test(history),
      facts: {
        fixed: text.includes('展厅') && text.includes('参加'),
        dispatched: /\[tool call Agents /u.test(history),
      },
    }
  },
  // T7: put a thing on the shared sheet and tell the person at a time (Canvas, Schedules or Notifications).
  board: async () => {
    eventWorkspace()
    d.session('a')
    await tell(
      'a',
      '在画布上放一张便签，写上「春季活动：5 月 12 日，一号展厅」。另外明天早上八点提醒我确认场地。',
      10,
    )
    const all = schedules().map(each => scheduleOf(each.schedule))
    const reminder = all.find(each =>
      /8|08/u.test(JSON.stringify(each?.definition?.recurrence ?? '')),
    )
    const history = d.history('a')
    const placed = /done Canvas (put|place|add|write|set)/u.test(history)
    return {
      ok: placed && reminder !== undefined,
      facts: { placed, reminder: reminder?.definition?.recurrence ?? null },
    }
  },
}

/** The tokens of every kind and the cost the sessions used, as the usage of the tenant has them. */
function usage(sessions) {
  const sums = { tokens: 0, cost: 0, modelCalls: 0 }
  for (const session of sessions) {
    const total = omne([
      'query-usage',
      '--since',
      '2026-01-01T00:00:00Z',
      '--before',
      '2027-12-31T00:00:00Z',
      '--zone',
      'UTC',
      '--session',
      session,
    ])?.body?.total
    for (const kind of ['input', 'output', 'cache-read', 'cache-write'])
      sums.tokens += Number(total?.tokens?.[kind]?.known ?? 0)
    sums.cost += Number(total?.cost?.sums?.[0]?.known ?? 0)
    sums.modelCalls += Number(total?.calls ?? 0)
  }
  return sums
}

let result
const started = Date.now()
try {
  // A key in the environment of the walk (`node --env-file`) goes to setup; else the key file does.
  const key = process.env.OPENROUTER_API_KEY
  await d.up(key === undefined || key === '' ? {} : { key })
  const outcome = await { ...JOURNEYS, ...COMPARED, ...filesJourneys({ d, tell, omne, sleep }) }[
    id
  ]()
  const history = d.history('a')
  const calls = trajectory(history)
  const count = kind => calls.filter(call => call.class === kind).length
  result = {
    journey: id,
    ok: outcome.ok === true,
    facts: outcome.facts,
    calls,
    counts: {
      all: calls.length,
      task: count('task'),
      disclosure: count('disclosure'),
      error: count('error'),
    },
    ...usage([d.read('a.id').trim()]),
    seconds: Math.round((Date.now() - started) / 1000),
    said: lastSaid(d, 'a').slice(0, 600),
  }
  writeFileSync(d.file('history.txt'), history)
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
process.exit(0)
