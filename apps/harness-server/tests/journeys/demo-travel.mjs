// The travel scene of the call demo, typed first: a simulated travel service (travel-peer.mjs, a real MCP endpoint)
// is connected to a fresh deployment, and one typed request has the agent search and book flights, a hotel and
// attraction tickets, then write the itinerary to a file. With the real model; nothing is booked anywhere real.
// usage: L_TREE=<tree> node demo-travel.mjs <run dir>.
import { spawn } from 'node:child_process'
import { existsSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pendingCards, reply } from './cards.mjs'
import { journey, sleep } from './lib.mjs'

const runs = (d, name) => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
const once = card =>
  (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id

/** Starts the simulated travel service and connects it to the deployment as the MCP endpoint `travel`. */
export async function travelUp(d) {
  spawn(
    process.execPath,
    [
      join(import.meta.dirname, 'travel-peer.mjs'),
      d.file('travel.json'),
      d.file('travel-state.json'),
    ],
    {
      detached: true,
      stdio: ['ignore', openSync(d.file('travel.out'), 'a'), openSync(d.file('travel.err'), 'a')],
    },
  ).unref()
  for (let i = 0; i < 30 && !existsSync(d.file('travel.json')); i += 1) await sleep(1000)
  const peer = JSON.parse(readFileSync(d.file('travel.json'), 'utf8'))
  d.omne([
    'asset',
    'create',
    'mcp:travel',
    '--data',
    '{"name":"travel","transport":"streamable-http","auth":"none"}',
  ])
  d.omne(['setting', 'set', 'mcp:travel', 'target', '--value', JSON.stringify(peer.target)])
  d.omne(['mcp', 'refresh', 'travel'])
  d.step(`仿真的出行服务在 ${peer.target}，订单页 ${peer.orders}`)
  return {
    ...peer,
    state: async () => (await fetch(`${peer.control}/state`)).json(),
    stop: () => {
      if (peer.pid > 1) process.kill(peer.pid, 'SIGTERM')
    },
  }
}

if (process.argv[1] === import.meta.filename)
  await journey(
    'demo-travel',
    '出行场景先打字走一遍：agent 在仿真的出行服务上查与订机票、酒店、门票，写出行程',
    async d => {
      const checks = []
      const check = (name, ok, detail) => {
        checks.push(ok)
        d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail}）` : ''}`)
      }
      await d.up()
      const travel = await travelUp(d)
      try {
        d.session('t')
        const before = runs(d, 't')
        d.say(
          't',
          '帮我安排一趟成都周末游，用 travel 接入点真的订下来：12 月 19 日（周六）上午从上海飞成都，' +
            '12 月 21 日（周一）晚上飞回上海，两个人，陈一鸣和林夏。住两晚，想住宽窄巷子附近，一间房。' +
            '20 日上午去看大熊猫，订两张票；另外再挑一个值得去的景区订上。' +
            '都订好之后把三天的行程和订单号、总花费写进 行程.md。',
        )
        const until = Date.now() + 15 * 60_000
        let cards = 0
        while (Date.now() < until && runs(d, 't') === before) {
          const card = pendingCards(d, 't')[0]?.card
          if (card !== undefined) {
            cards += 1
            reply(d, card, String(once(card)), `demo-travel-${String(Date.now())}`)
          }
          await sleep(3000)
        }
        const state = await travel.state()
        const kinds = kind => state.orders.filter(each => each.kind === kind)
        d.step(`agent 调了 ${String(state.calls.length)} 次出行服务，放行了 ${String(cards)} 张卡`)
        for (const each of state.orders)
          d.step(`订单 ${each.order}：${each.title}，${each.detail}，¥${String(each.total)}`)
        check('这一轮答完了', runs(d, 't') > before)
        check(
          '去程与回程各订了一张两个人的机票',
          kinds('flight').length === 2 && kinds('flight').every(each => each.count === 2),
          String(kinds('flight').length),
        )
        check(
          '去程是 19 日上午、回程是 21 日晚上',
          /2026-12-19 (09|12)/u.test(kinds('flight')[0]?.detail ?? '') &&
            /2026-12-21 (19|21)/u.test(kinds('flight')[1]?.detail ?? ''),
        )
        check(
          '订了宽窄巷子附近的酒店两晚',
          kinds('hotel').some(each => /宽窄巷子/u.test(each.title) && /2 晚/u.test(each.detail)),
        )
        check(
          '订了 20 日上午的熊猫基地门票两张',
          kinds('ticket').some(
            each =>
              /熊猫/u.test(each.title) && /2026-12-20 上午/u.test(each.detail) && each.count === 2,
          ),
        )
        check('另外订了一个景区', kinds('ticket').length >= 2, String(kinds('ticket').length))
        const history = d.history('t')
        check('写了行程文件', /行程\.md/u.test(history))
        const last = history
          .split('\n')
          .findLast(line => /^#\d+ message\.assistant: (?!\[tool call)/u.test(line))
        d.step(`agent 最后说：${(last ?? '').slice(0, 600)}`)
        return { result: checks.every(Boolean) ? '走通' : '走不通' }
      } finally {
        travel.stop()
      }
    },
  )
