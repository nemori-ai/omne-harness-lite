// A simulated travel service for the call demo, as its own process: a real MCP server (streamable HTTP) with
// flights, hotels and attraction tickets to search and to book. Orders have state: seats and rooms run out, an
// order can be read back and cancelled. Nothing here reaches a real airline or hotel.
// usage: node travel-peer.mjs <file to write {target, control, pid} to> [state file]
// control: GET /orders (a page a person reads, refreshing itself), GET /state (JSON: orders and calls)
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'

const [, , outFile, stateFile] = process.argv

const CITIES = ['上海', '北京', '成都', '杭州', '西安', '广州', '深圳', '重庆']
const AIRLINES = [
  ['MU', '东方航空'],
  ['CA', '中国国航'],
  ['3U', '四川航空'],
  ['CZ', '南方航空'],
  ['HO', '吉祥航空'],
]
const DEPARTURES = ['07:20', '09:05', '12:40', '15:30', '19:10', '21:45']

const HOTELS = {
  成都: [
    [
      'H-CD01',
      '春熙路雅居酒店',
      '春熙路·太古里',
      468,
      4.6,
      '步行到太古里 5 分钟，地铁 2、3 号线春熙路站',
    ],
    ['H-CD02', '宽窄巷子院落客栈', '宽窄巷子', 588, 4.8, '川西院落，出门就是宽窄巷子'],
    ['H-CD03', '锦江宾馆', '天府广场', 820, 4.7, '老牌五星，地铁 1 号线锦江宾馆站'],
    ['H-CD04', '熊猫基地青年旅舍', '成华区·熊猫基地', 198, 4.3, '到熊猫基地南门车程 10 分钟'],
    ['H-CD05', '武侯祠锦里精选酒店', '武侯祠·锦里', 398, 4.5, '步行到锦里 3 分钟'],
  ],
  杭州: [
    ['H-HZ01', '西湖湖滨酒店', '湖滨', 698, 4.7, '步行到西湖 2 分钟'],
    ['H-HZ02', '灵隐山居', '灵隐', 520, 4.6, '靠近灵隐寺与北高峰'],
  ],
  西安: [
    ['H-XA01', '钟楼城景酒店', '钟楼', 430, 4.5, '窗外是钟楼，回民街步行 5 分钟'],
    ['H-XA02', '大雁塔唐风客栈', '大雁塔', 365, 4.4, '大唐不夜城步行可达'],
  ],
  北京: [
    ['H-BJ01', '前门四合院酒店', '前门', 760, 4.6, '步行到天安门广场 15 分钟'],
    ['H-BJ02', '三里屯精选酒店', '三里屯', 640, 4.4, '地铁 10 号线团结湖站'],
  ],
}

const ATTRACTIONS = {
  成都: [
    [
      'A-CD01',
      '成都大熊猫繁育研究基地',
      55,
      '07:30–18:00',
      '3–4 小时',
      ['上午场 07:30–12:00', '下午场 12:00–18:00'],
      '熊猫上午最活跃，建议订上午场、八点前到',
    ],
    [
      'A-CD02',
      '都江堰景区',
      80,
      '08:00–18:00',
      '半天',
      ['全天'],
      '离市区约 1 小时车程，可与青城山同日',
    ],
    ['A-CD03', '武侯祠博物馆', 50, '09:00–18:00', '2 小时', ['全天'], '出门左转就是锦里'],
    ['A-CD04', '杜甫草堂', 50, '09:00–18:00', '1.5 小时', ['全天'], '园林清幽，适合下午'],
    [
      'A-CD05',
      '金沙遗址博物馆',
      70,
      '09:00–18:00',
      '2 小时',
      ['全天'],
      '太阳神鸟金饰在这里，周一闭馆',
    ],
    ['A-CD06', '宽窄巷子', 0, '全天开放', '2 小时', ['免预约'], '免费，不用订票，傍晚去最好'],
  ],
  杭州: [
    ['A-HZ01', '灵隐寺·飞来峰', 75, '07:00–18:00', '3 小时', ['全天'], '早上人少'],
    ['A-HZ02', '西湖游船', 70, '08:00–17:00', '1 小时', ['全天'], '到三潭印月'],
  ],
  西安: [
    [
      'A-XA01',
      '秦始皇帝陵博物院（兵马俑）',
      120,
      '08:30–18:00',
      '半天',
      ['上午场', '下午场'],
      '离市区约 1 小时车程',
    ],
    [
      'A-XA02',
      '陕西历史博物馆',
      0,
      '09:00–17:30',
      '3 小时',
      ['上午场', '下午场'],
      '免费但要预约，周一闭馆',
    ],
  ],
  北京: [
    ['A-BJ01', '故宫博物院', 60, '08:30–17:00', '半天', ['上午场', '下午场'], '周一闭馆，提前预约'],
    ['A-BJ02', '八达岭长城', 40, '06:30–19:00', '半天', ['全天'], '离市区约 1.5 小时车程'],
  ],
}

const hash = text => {
  let seed = 2166136261
  for (const char of text) seed = Math.imul(seed ^ char.codePointAt(0), 16777619) >>> 0
  return seed
}
const clock = minutes => {
  const day = ((minutes % 1440) + 1440) % 1440
  return `${String(Math.floor(day / 60)).padStart(2, '0')}:${String(day % 60).padStart(2, '0')}`
}
const minutesOf = text => Number(text.slice(0, 2)) * 60 + Number(text.slice(3))
const DATE = /^\d{4}-\d{2}-\d{2}$/u
const nights = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/** The flights of one day between two cities: the same question gets the same flights. */
function flightsOf(from, to, date) {
  if (!CITIES.includes(from) || !CITIES.includes(to) || from === to) return []
  const seed = hash(`${from}>${to}`)
  const duration = 120 + (seed % 90)
  return DEPARTURES.map((departs, index) => {
    const each = hash(`${from}>${to}/${String(index)}`)
    const [code, airline] = AIRLINES[each % AIRLINES.length]
    const flight = `${code}${String(5000 + (each % 4000))}`
    const day = hash(`${flight}/${date}`)
    return {
      flight,
      airline,
      from,
      to,
      date,
      departs,
      arrives: clock(minutesOf(departs) + duration),
      price: 620 + (each % 9) * 70 + (index === 1 || index === 3 ? 180 : 0),
      // The cheapest morning flight is sold out on every day: a search shows why the next one is taken.
      seats: index === 0 ? 0 : 2 + (day % 8),
    }
  })
}

const state =
  stateFile !== undefined && existsSync(stateFile)
    ? JSON.parse(readFileSync(stateFile, 'utf8'))
    : { orders: [], calls: [], next: 1001 }
const save = () => {
  if (stateFile !== undefined) writeFileSync(stateFile, JSON.stringify(state, null, 2))
}
const taken = (kind, key) =>
  state.orders
    .filter(order => order.kind === kind && order.key === key && order.status !== '已取消')
    .reduce((sum, order) => sum + order.count, 0)

function order(kind, key, count, total, facts) {
  const made = {
    order: `${{ flight: 'F', hotel: 'H', ticket: 'T' }[kind]}-${String(state.next)}`,
    kind,
    key,
    count,
    total,
    status: { flight: '已出票', hotel: '已确认', ticket: '已出票' }[kind],
    madeAt: new Date().toISOString(),
    ...facts,
  }
  state.next += 1
  state.orders.push(made)
  save()
  return made
}

const said = value => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] })
const refused = text => ({ isError: true, content: [{ type: 'text', text }] })
const hotelOf = id =>
  Object.entries(HOTELS).flatMap(([city, hotels]) =>
    hotels.filter(each => each[0] === id).map(each => ({ city, each })),
  )[0]
const attractionOf = id =>
  Object.entries(ATTRACTIONS).flatMap(([city, list]) =>
    list.filter(each => each[0] === id).map(each => ({ city, each })),
  )[0]
const ROOMS = 3
const SLOT_TICKETS = 20

const date = z.string().regex(DATE).describe('日期，写成 YYYY-MM-DD')

function tools(server) {
  const tool = (name, description, shape, run) =>
    server.registerTool(name, { description, inputSchema: z.object(shape) }, async input => {
      state.calls.push({ tool: name, input, at: new Date().toISOString() })
      save()
      return run(input)
    })

  tool(
    'search_flights',
    '查某一天两个城市之间的航班：航班号、起降时刻、票价（元/人，经济舱）、余票。城市写中文名，例如 上海、成都。',
    { from: z.string().describe('出发城市'), to: z.string().describe('到达城市'), date },
    ({ from, to, date: day }) => {
      const flights = flightsOf(from, to, day).map(each => ({
        ...each,
        seats: Math.max(0, each.seats - taken('flight', `${each.flight}/${day}`)),
      }))
      return flights.length === 0
        ? refused(`没有 ${from} 到 ${to} 的航班。有航班的城市：${CITIES.join('、')}`)
        : said({ flights })
    },
  )
  tool(
    'book_flight',
    '订机票并出票。先用 search_flights 查到航班号再订。答订单号与总价。',
    {
      flight: z.string().describe('航班号，例如 MU5401'),
      from: z.string(),
      to: z.string(),
      date,
      passengers: z.array(z.string()).min(1).describe('每位乘机人的姓名'),
    },
    ({ flight, from, to, date: day, passengers }) => {
      const found = flightsOf(from, to, day).find(each => each.flight === flight)
      if (found === undefined) return refused(`${day} 没有 ${from} 到 ${to} 的航班 ${flight}`)
      const left = found.seats - taken('flight', `${flight}/${day}`)
      if (left < passengers.length)
        return refused(
          `${flight} 只剩 ${String(Math.max(0, left))} 张票，订不了 ${String(passengers.length)} 张`,
        )
      return said(
        order('flight', `${flight}/${day}`, passengers.length, found.price * passengers.length, {
          title: `${found.airline} ${flight} ${from}→${to}`,
          detail: `${day} ${found.departs}–${found.arrives}，${passengers.join('、')}`,
        }),
      )
    },
  )
  tool(
    'search_hotels',
    '查一个城市的酒店：位置、每晚房价（元）、评分、那几晚还剩几间。',
    { city: z.string().describe('城市'), check_in: date, check_out: date },
    ({ city, check_in: from, check_out: to }) => {
      const hotels = HOTELS[city]
      if (hotels === undefined)
        return refused(`没有 ${city} 的酒店。有酒店的城市：${Object.keys(HOTELS).join('、')}`)
      if (nights(from, to) < 1) return refused('退房日期要晚于入住日期')
      return said({
        nights: nights(from, to),
        hotels: hotels.map(([hotel, name, area, price, rating, note]) => ({
          hotel,
          name,
          area,
          price_per_night: price,
          rating,
          note,
          rooms_left: Math.max(0, ROOMS - taken('hotel', `${hotel}/${from}`)),
        })),
      })
    },
  )
  tool(
    'book_hotel',
    '订酒店。先用 search_hotels 查到酒店编号再订。答订单号与总价。',
    {
      hotel: z.string().describe('酒店编号，例如 H-CD01'),
      check_in: date,
      check_out: date,
      rooms: z.number().int().min(1).describe('几间'),
      guest: z.string().describe('入住人姓名'),
    },
    ({ hotel, check_in: from, check_out: to, rooms, guest }) => {
      const found = hotelOf(hotel)
      if (found === undefined) return refused(`没有编号是 ${hotel} 的酒店`)
      const stay = nights(from, to)
      if (stay < 1) return refused('退房日期要晚于入住日期')
      const left = ROOMS - taken('hotel', `${hotel}/${from}`)
      if (left < rooms)
        return refused(`${found.each[1]} 那几晚只剩 ${String(Math.max(0, left))} 间`)
      return said(
        order('hotel', `${hotel}/${from}`, rooms, found.each[3] * stay * rooms, {
          title: `${found.each[1]}（${found.city}·${found.each[2]}）`,
          detail: `${from} 入住，${to} 退房，${String(stay)} 晚 ${String(rooms)} 间，${guest}`,
        }),
      )
    },
  )
  tool(
    'search_attractions',
    '查一个城市的景区：门票（元/人）、开放时间、建议游玩多久、可订的场次与提示。',
    { city: z.string().describe('城市') },
    ({ city }) => {
      const list = ATTRACTIONS[city]
      if (list === undefined)
        return refused(`没有 ${city} 的景区。有景区的城市：${Object.keys(ATTRACTIONS).join('、')}`)
      return said({
        attractions: list.map(([attraction, name, price, open, visit, slots, tip]) => ({
          attraction,
          name,
          ticket_price: price,
          open,
          suggested_visit: visit,
          slots,
          tip,
        })),
      })
    },
  )
  tool(
    'book_tickets',
    '订景区门票。先用 search_attractions 查到景区编号与场次再订。免预约的景区不用订。答订单号与总价。',
    {
      attraction: z.string().describe('景区编号，例如 A-CD01'),
      date,
      slot: z.string().describe('场次，照 search_attractions 答的写'),
      count: z.number().int().min(1).describe('几张'),
      visitor: z.string().describe('取票人姓名'),
    },
    ({ attraction, date: day, slot, count, visitor }) => {
      const found = attractionOf(attraction)
      if (found === undefined) return refused(`没有编号是 ${attraction} 的景区`)
      const [, name, price, , , slots] = found.each
      if (slots.includes('免预约')) return refused(`${name} 免预约，不用订票`)
      if (!slots.includes(slot))
        return refused(`${name} 没有「${slot}」这一场，可订：${slots.join('、')}`)
      const left = SLOT_TICKETS - taken('ticket', `${attraction}/${day}/${slot}`)
      if (left < count)
        return refused(`${name} ${day} ${slot} 只剩 ${String(Math.max(0, left))} 张`)
      return said(
        order('ticket', `${attraction}/${day}/${slot}`, count, price * count, {
          title: `${name} 门票`,
          detail: `${day} ${slot}，${String(count)} 张，${visitor}`,
        }),
      )
    },
  )
  tool('list_orders', '读回已经下的全部订单：订单号、内容、金额、状态，以及合计。', {}, () =>
    said({
      orders: state.orders,
      total: state.orders
        .filter(each => each.status !== '已取消')
        .reduce((sum, each) => sum + each.total, 0),
    }),
  )
  tool(
    'cancel_order',
    '取消一个订单，名额放回去。',
    { order: z.string().describe('订单号，例如 F-1001') },
    ({ order: id }) => {
      const found = state.orders.find(each => each.order === id)
      if (found === undefined) return refused(`没有订单 ${id}`)
      found.status = '已取消'
      save()
      return said(found)
    },
  )
}

const escape = text =>
  String(text).replace(
    /[&<>"]/gu,
    char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char],
  )

/** The orders as a person reads them. */
function ordersPage() {
  const live = state.orders.filter(each => each.status !== '已取消')
  const total = live.reduce((sum, each) => sum + each.total, 0)
  const kind = { flight: '机票', hotel: '酒店', ticket: '门票' }
  const rows = state.orders
    .map(
      each => `<li class="${each.status === '已取消' ? 'gone' : ''}">
  <span class="kind">${kind[each.kind]}</span>
  <div><b>${escape(each.title)}</b><p>${escape(each.detail)}</p></div>
  <div class="money"><b>¥${String(each.total)}</b><p>${escape(each.order)} · ${escape(each.status)}</p></div>
</li>`,
    )
    .join('\n')
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="refresh" content="2">
<title>我的订单 · 出行服务（仿真）</title>
<style>
body{margin:0;padding:28px 32px;background:#f5f3ec;color:#1f1d1a;font:15px/1.6 -apple-system,"PingFang SC",sans-serif}
h1{font-size:20px;margin:0 0 2px} .sub{color:#8a857a;font-size:13px;margin:0 0 20px}
ul{list-style:none;margin:0;padding:0} li{display:flex;gap:14px;align-items:flex-start;padding:14px 0;border-top:1px solid #dfdacd}
li p{margin:0;color:#6f6a60;font-size:13px} .kind{flex:none;border:1px solid #b9b3a4;border-radius:999px;padding:0 10px;font-size:12px;line-height:22px;margin-top:2px}
li>div:nth-child(2){flex:1} .money{text-align:right} .gone{opacity:.45;text-decoration:line-through}
.total{border-top:2px solid #1f1d1a;margin-top:6px;padding-top:12px;display:flex;justify-content:space-between;font-size:17px}
.empty{color:#8a857a;padding:28px 0;border-top:1px solid #dfdacd}
</style>
<h1>我的订单</h1><p class="sub">出行服务 · 仿真环境，不会真的出票或扣款</p>
${state.orders.length === 0 ? '<p class="empty">还没有订单。</p>' : `<ul>${rows}</ul>`}
<div class="total"><span>合计（${String(live.length)} 单）</span><b>¥${String(total)}</b></div>`
}

const transports = new Map()
const http = createServer(async (request, response) => {
  const path = new URL(request.url ?? '/', 'http://x').pathname
  if (request.method === 'GET' && path === '/orders') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(ordersPage())
    return
  }
  if (request.method === 'GET' && path === '/state') {
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(state))
    return
  }
  if (path !== '/mcp') {
    response.writeHead(404).end()
    return
  }
  const session = request.headers['mcp-session-id']
  const known = typeof session === 'string' ? transports.get(session) : undefined
  if (known !== undefined) {
    await known.handleRequest(request, response)
    return
  }
  if (request.method === 'POST' && session === undefined) {
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: id => void transports.set(id, transport),
    })
    transport.onclose = () => {
      if (transport.sessionId !== undefined) transports.delete(transport.sessionId)
    }
    const server = new McpServer(
      { name: 'travel-sim', version: '1' },
      { capabilities: { tools: {} } },
    )
    tools(server)
    await server.connect(transport)
    await transport.handleRequest(request, response)
    return
  }
  response
    .writeHead(404, { 'content-type': 'application/json' })
    .end(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'no session' } }),
    )
})

// `fetch` refuses the WHATWG "bad ports", so the port is taken above them.
const port = 20_000 + Math.floor(Math.random() * 40_000)
http.listen(port, '127.0.0.1', () => {
  const origin = `http://127.0.0.1:${String(port)}`
  const out = {
    target: `${origin}/mcp`,
    control: origin,
    orders: `${origin}/orders`,
    pid: process.pid,
  }
  if (outFile !== undefined) writeFileSync(outFile, JSON.stringify(out))
  console.log(JSON.stringify(out))
})
process.on('SIGTERM', () => http.close(() => process.exit(0)))
