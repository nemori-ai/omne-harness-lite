// Journey 19 (CA02, notifications scene 16, J-NO13): the person says one sentence to a session — watch the
// issues of this repository, give me a report every morning — and the agent follows the official Skill watch-and-report:
// it subscribes to the issue events, makes a schedule that writes the report in this session, and writes each report
// as a post with a replacement key. On the lab clock: the next morning one report is on the person's panel; the morning
// after, the new report replaces the old one; the report names the session it came from. With the real model.
// usage: L_TREE=<tree> node j19.mjs <run dir>.
import { spawn } from 'node:child_process'
import { existsSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey, sleep } from './lib.mjs'
import { labUp } from './lab.mjs'
import { ownerOf } from './owner.mjs'
import { pendingCards, reply } from './cards.mjs'

const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const short = value => JSON.stringify(value ?? null).slice(0, 500)
const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
const said = (d, name) => {
  const lines = d.history(name).split('\n')
  const last = lines.findLastIndex(line => /^#\d+ message\.assistant: (?!\[tool call)/u.test(line))
  return last < 0
    ? ''
    : lines
        .slice(last)
        .join('\n')
        .replace(/^#\d+ message\.assistant: /u, '')
        .slice(0, 800)
}
const once = card =>
  (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id

await journey(
  'j19',
  '盯一件事：一句话让会话盯仓库的 issue，每天早上一份报告，新的一份顶替旧的',
  async d => {
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
    }
    /** Says a thing to a session, letting through the cards it raises the way a person lets one action through. */
    async function tell(name, text, minutes = 12) {
      const before = runs(d, name)
      d.say(name, text)
      const until = Date.now() + minutes * 60_000
      while (Date.now() < until && runs(d, name) === before) {
        const card = pendingCards(d, name)[0]?.card
        if (card !== undefined)
          reply(d, card, String(once(card)), `j19-${name}-${String(Date.now())}`)
        await sleep(3000)
      }
      return runs(d, name) > before
    }
    const until = async (read, done, minutes) => {
      const end = Date.now() + minutes * 60_000
      for (;;) {
        const seen = await read()
        if (done(seen) || Date.now() > end) return seen
        await sleep(10_000)
      }
    }

    const clock = await labUp(d)
    // The test issue tracker, as an MCP endpoint that brings events.
    spawn(
      process.execPath,
      [
        '--experimental-strip-types',
        join(import.meta.dirname, 'mcp-issues-peer.mjs'),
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
    const at = async path => (await fetch(`${peer.control}${path}`)).json()
    d.omne([
      'asset',
      'create',
      'mcp:issues',
      '--data',
      '{"name":"issues","transport":"streamable-http","auth":"none"}',
    ])
    d.omne(['setting', 'set', 'mcp:issues', 'target', '--value', JSON.stringify(peer.target)])
    d.omne(['mcp', 'refresh', 'issues'])
    d.step(`测试的 issue 服务在 ${peer.target}`)

    d.session('w')
    const session = d.read('w.id').trim()
    const asked = await tell(
      'w',
      '帮我盯着 omne 这个仓库的 issue（issues 接入点的 issue.opened 事件），每天早上九点给我一份报告。',
      15,
    )
    d.step(`agent 答：${said(d, 'w').slice(0, 300)}`)
    const schedules = json(d.omne(['schedule', 'list']).stdout)?.body?.items ?? []
    const mine = schedules.find(item =>
      JSON.stringify(
        json(d.omne(['schedule', 'show', '--schedule', item.schedule]).stdout)?.body?.definition ??
          '',
      ).includes(session),
    )
    const definition =
      mine === undefined
        ? undefined
        : json(d.omne(['schedule', 'show', '--schedule', mine.schedule]).stdout)?.body?.definition
    check(
      'agent 照一句话建了在本会话里写报告的定时安排',
      asked &&
        definition !== undefined &&
        /\b9\b|09/u.test(JSON.stringify(definition.recurrence ?? '')),
      short([mine?.label, definition?.recurrence, definition?.purpose?.work?.session]),
    )
    const { client, tenant } = await ownerOf(d)

    // Things happen in the repository during the day.
    await at(
      '/emit?id=101&repo=omne&title=' + encodeURIComponent('登录页在窄屏上错位') + '&author=alice',
    )
    await at(
      '/emit?id=102&repo=omne&title=' + encodeURIComponent('日程页缺少新建入口') + '&author=bob',
    )
    await sleep(15_000)

    /** The person's inbox: the reports the agent wrote. */
    const reports = async () => {
      const page = await client['list-inbox']({
        tenant,
        recipient: { kind: 'person' },
        filter: 'all',
        after: null,
        limit: 100,
      })
      return (page.body?.entries ?? []).filter(item => item.source === 'agent.posts')
    }
    // The next due morning, as the schedule itself says (it follows the person's time zone): set the clock just past it.
    const nextOf = () =>
      json(d.omne(['schedule', 'show', '--schedule', mine?.schedule ?? '']).stdout)?.body?.next?.at
    /** The Jobs of the schedule, newest first. */
    const jobs = () =>
      (
        json(d.omne(['schedule', 'jobs', '--schedule', mine?.schedule ?? '']).stdout)?.body
          ?.items ?? []
      ).flatMap(item => (item.job ? [item.job] : []))
    const mornings = []
    const issues = [
      [],
      [[103, '通知页的报告画法', 'carol']],
      [[104, '桌面窗口最小化后图标消失', 'dave']],
    ]
    for (const [index, emitted] of issues.entries()) {
      for (const [id, title, author] of emitted)
        await at(
          `/emit?id=${String(id)}&repo=omne&title=${encodeURIComponent(title)}&author=${author}`,
        )
      if (emitted.length > 0) await sleep(15_000)
      const due = nextOf()
      const seen = new Set(mornings.map(morning => morning.report?.event))
      const before = jobs().length
      await clock.set(new Date(Date.parse(due ?? (await clock.read()).wall) + 30_000).toISOString())
      const items = await until(reports, list => list.some(item => !seen.has(item.event)), 15)
      const done = await until(
        async () => jobs(),
        list => list.length > before && list[0]?.state === 'concluded',
        15,
      )
      const report = items.find(item => !seen.has(item.event))
      mornings.push({ due, report, job: done[0], items })
      d.step(
        `第 ${String(index + 2)} 天（${String(due)}）：报告 ${short([report?.title, report?.level, report?.replaceKey])}；作业 ${short([done[0]?.state, done[0]?.outcome, done[0]?.reason])}`,
      )
    }
    const [day2, day3, day4] = mornings.map(morning => morning.report)
    check(
      '第二天早上，面板上有一份报告，是「例行的一条」，写明出自哪个会话、带替换键',
      day2?.type === 'routine' && day2?.subject === session && typeof day2?.replaceKey === 'string',
      short([day2?.type, day2?.subject, day2?.replaceKey]),
    )
    const last = mornings.at(-1)?.items ?? []
    const live = last.filter(
      item => item.marks?.supersededBy === null || item.marks?.supersededBy === undefined,
    )
    const byEvent = event => last.find(item => item.event === event)
    // Read on the third morning: later reports point every older one at the newest.
    const onDay3 = mornings[1]?.items ?? []
    const day2On3 = onDay3.find(item => item.event === day2?.event)
    check(
      '第三天的报告顶替了第二天的（第三天早上读）',
      day3 !== undefined &&
        day3.replaceKey === day2?.replaceKey &&
        day2On3?.marks?.supersededBy?.event === day3.event,
      short(day2On3?.marks),
    )
    check(
      '同一个替换键连写三份：只有最新的一份没被顶替，前两份都显示被顶替，都是弱的（不弹出）',
      day4 !== undefined &&
        live.length === 1 &&
        live[0]?.event === day4.event &&
        [day2, day3].every(item => byEvent(item?.event)?.marks?.supersededBy) &&
        [day2, day3, day4].every(item => item?.level === 'weak'),
      short(last.map(item => [item.title, item.level, item.marks?.supersededBy?.event ?? null])),
    )
    check(
      '报告点进去是那个会话（报告的对象就是这个会话）',
      [day2, day3, day4].every(item => item?.subject === session),
      short(day4?.subject),
    )
    check(
      '每天早上那份作业都做成了，不是「失败了」',
      mornings.every(
        morning => morning.job?.state === 'concluded' && morning.job?.outcome === 'succeeded',
      ),
      short(mornings.map(morning => [morning.job?.outcome, morning.job?.reason])),
    )
    const page = await client['list-inbox']({
      tenant,
      recipient: { kind: 'person' },
      filter: 'all',
      after: null,
      limit: 100,
    })
    const scheduleNotes = (page.body?.entries ?? [])
      .filter(item => item.source === 'schedule.jobs')
      .map(item => [item.type, item.level])
    d.step(`人收件箱里日程来源的提醒：${short(scheduleNotes)}`)
    check(
      '会话正忙的那几个早上，没有一条「受阻」的提醒',
      !scheduleNotes.some(([type]) => type === 'blocked'),
      short(scheduleNotes),
    )
    const body = await client['read-notification']({
      tenant,
      recipient: { kind: 'person' },
      source: 'agent.posts',
      event: day4?.event ?? '',
    })
    const read = body.body ?? {}
    d.step(
      `最新一份报告正文：${String(read.body ?? read.content ?? Object.keys(read).join(',')).slice(0, 400)}`,
    )

    process.kill(peer.pid, 'SIGTERM')
    clock.stop()
    await d.down()
    return { result: checks.every(Boolean) ? '走通' : '走不通' }
  },
)
