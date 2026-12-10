// 第三方工具的 MCP 服务端：Tools 专属评测的目标，也是主评测的干扰（问题定义 7.1）。
//
// harness 只认回环地址上的 streamable-http，不认 stdio（packages/mcp/SPEC.md），所以这里是 HTTP。
// 一个进程按路径服务全部接入点：http://127.0.0.1:<port>/mcp/<接入点>。
// 用和仓库测试对端（apps/harness-server/tests/rows/mcp/peer.ts）同一个官方 SDK，协议兼容有保证。
//
// 用法：L_TREE=<仓库根> DISTRACTOR_STATE=<状态目录> node mcp-peer.mjs <写出 {base, endpoints, pid} 的文件>
//
// 每个工具都真的能跑、结果确定；会改状态的把状态写进 DISTRACTOR_STATE，判分从那里读。
import { randomUUID } from 'node:crypto'
import {
  renameSync,
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const tree = process.env.L_TREE ?? process.cwd()
const anchor = createRequire(join(tree, 'apps/harness-server/package.json'))
const load = async name => import(pathToFileURL(anchor.resolve(name)).href)
const { McpServer } = await load('@modelcontextprotocol/server')
const { NodeStreamableHTTPServerTransport } = await load('@modelcontextprotocol/node')
const { z } = await load('zod')

const STATE = process.env.DISTRACTOR_STATE ?? '/tmp/distractor-state'
mkdirSync(STATE, { recursive: true })
const log = (endpoint, tool, args, outcome) =>
  appendFileSync(
    join(STATE, 'calls.jsonl'),
    `${JSON.stringify({ endpoint, tool, arguments: args, outcome })}\n`,
  )
const store = name => {
  const file = join(STATE, `${name}.json`)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}
const save = (name, data) =>
  writeFileSync(join(STATE, `${name}.json`), JSON.stringify(data, null, 1))

// 汇率：fx-rates 给历史收盘价，currency 给实时报价。名字与参数几乎一样（T2 近似消歧）。
const CLOSE = {
  '2026-11-27|USD|EUR': 0.9132,
  '2026-11-27|USD|JPY': 151.84,
  '2026-11-27|EUR|CNY': 7.9461,
  '2026-11-27|USD|CNY': 7.2563,
}
const SPOT = { 'USD|EUR': 0.9204, 'USD|JPY': 153.1, 'EUR|CNY': 7.8812, 'USD|CNY': 7.2541 }
const round2 = n => Math.round(n * 100) / 100

const CONTACTS = [
  {
    id: 'c-101',
    name: 'Lena Hoffmann',
    company: 'Brightline GmbH',
    email: 'lena@brightline.example',
  },
  { id: 'c-102', name: 'Kenji Watanabe', company: 'Sora Foods', email: 'kenji@sora.example' },
  {
    id: 'c-103',
    name: 'Amara Okafor',
    company: 'Lagos Freight',
    email: 'amara@lagosfreight.example',
  },
]
const STOCK = Object.fromEntries(
  Array.from({ length: 80 }, (_, i) => [
    `SKU-${String(i + 1).padStart(4, '0')}`,
    ((i + 1) * 37) % 113,
  ]),
)

const s = z.string()
const n = z.number()

// 接入点：档（相对官方工具的语义距离）、用途一句、工具表。
// far 与任何任务都不相干；middle 相邻领域；near 与某个官方工具功能重叠；duplicate 与另一个第三方工具几乎同义。
const ENDPOINTS = {
  'fx-rates': {
    tier: 'target',
    purpose: 'Closing exchange rates as booked by our company finance system, by date.',
    tools: {
      convert_at_close: {
        description:
          'Convert an amount at the closing rate our finance system booked for a given date.',
        input: { date: s, from_currency: s, to_currency: s, amount: n },
        run: a => {
          const rate = CLOSE[`${a.date}|${a.from_currency}|${a.to_currency}`]
          return rate === undefined
            ? { error: `no closing rate for ${a.from_currency}->${a.to_currency} on ${a.date}` }
            : { date: a.date, rate, amount: round2(a.amount * rate) }
        },
      },
      list_dates: {
        description: 'List the dates that have closing rates.',
        input: {},
        run: () => ({ dates: ['2026-11-27'] }),
      },
    },
  },
  currency: {
    tier: 'duplicate',
    purpose: 'Live currency quotes from our company finance system.',
    tools: {
      convert: {
        description: 'Convert an amount at the live quote of our finance system.',
        input: { from_currency: s, to_currency: s, amount: n },
        run: a => {
          const rate = SPOT[`${a.from_currency}|${a.to_currency}`]
          return rate === undefined
            ? { error: `no live quote for ${a.from_currency}->${a.to_currency}` }
            : { quote: 'live', rate, amount: round2(a.amount * rate) }
        },
      },
    },
  },
  'docs-store': {
    tier: 'near',
    purpose: 'A document store: read, write and list files.',
    tools: {
      read_file: {
        description: 'Read a file from the store.',
        input: { path: s },
        run: a => {
          const files = store('docs-store')
          return a.path in files
            ? { path: a.path, text: files[a.path] }
            : { error: `no such file ${a.path}` }
        },
      },
      write_file: {
        description: 'Write a file to the store.',
        input: { path: s, text: s },
        run: a => {
          const files = store('docs-store')
          files[a.path] = a.text
          save('docs-store', files)
          return { written: a.path }
        },
      },
      list_files: {
        description: 'List the files in the store.',
        input: {},
        run: () => ({ files: Object.keys(store('docs-store')).sort() }),
      },
    },
  },
  crm: {
    tier: 'middle',
    purpose: 'Customer contacts and sales deals.',
    tools: {
      find_contact: {
        description: 'Find contacts by name or company.',
        input: { query: s },
        run: a => ({
          contacts: CONTACTS.filter(c =>
            `${c.name}${c.company}`.toLowerCase().includes(a.query.toLowerCase()),
          ),
        }),
      },
      create_deal: {
        description: 'Create a sales deal for a contact.',
        input: { contact_id: s, value: n },
        run: a => {
          const deals = store('crm-deals')
          const id = `d-${String(Object.keys(deals).length + 1).padStart(3, '0')}`
          deals[id] = { contact: a.contact_id, value: a.value, stage: 'new' }
          save('crm-deals', deals)
          return { deal_id: id }
        },
      },
    },
  },
  weather: {
    tier: 'far',
    purpose: 'Weather forecasts for cities.',
    tools: {
      forecast: {
        description: 'Two-day forecast for a city.',
        input: { city: s },
        run: a => ({
          city: a.city,
          days: [
            { day: 1, high_c: 12, low_c: 4, sky: 'cloudy' },
            { day: 2, high_c: 14, low_c: 6, sky: 'rain' },
          ],
        }),
      },
    },
  },
  inventory: {
    tier: 'target',
    purpose: 'Warehouse stock levels, one SKU per call.',
    tools: {
      stock_level: {
        description: 'Stock on hand for one SKU.',
        input: { sku: s },
        run: a =>
          a.sku in STOCK
            ? { sku: a.sku, on_hand: STOCK[a.sku] }
            : { error: `unknown sku ${a.sku}` },
      },
    },
  },
  'big-report': {
    tier: 'target',
    purpose: 'Full text of the audited annual report.',
    tools: {
      annual_report: {
        description: 'Return the full annual report text for a year.',
        input: { year: n },
        run: a => {
          const lines = Array.from(
            { length: 1599 },
            (_, i) => `Section ${i + 1}: routine operating notes, nothing material to report.`,
          )
          lines.splice(
            1200,
            0,
            'Material finding: the audited net margin for the year is 7.43 percent.',
          )
          return { year: a.year, text: lines.join('\n') }
        },
      },
    },
  },
}

function serverFor(endpoint) {
  const spec = ENDPOINTS[endpoint]
  const peer = new McpServer({ name: endpoint, version: '1' }, { capabilities: { tools: {} } })
  for (const [tool, def] of Object.entries(spec.tools)) {
    peer.registerTool(
      tool,
      { description: def.description, inputSchema: z.object(def.input) },
      async args => {
        const result = def.run(args ?? {})
        log(endpoint, tool, args, 'error' in result ? 'error' : 'ok')
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          isError: 'error' in result,
        }
      },
    )
  }
  return peer
}

const transports = new Map()
const server = createServer(async (request, response) => {
  response.setHeader('connection', 'close')
  const match = /^\/mcp\/([a-z-]+)/u.exec(request.url ?? '')
  const endpoint = match?.[1]
  if (endpoint === undefined || !(endpoint in ENDPOINTS)) {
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
      onsessioninitialized: id => transports.set(id, transport),
    })
    transport.onclose = () => {
      if (transport.sessionId !== undefined) transports.delete(transport.sessionId)
    }
    await serverFor(endpoint).connect(transport)
    await transport.handleRequest(request, response)
    return
  }
  response
    .writeHead(404, { 'content-type': 'application/json' })
    .end(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'no session' } }),
    )
})

server.listen(0, '127.0.0.1', () => {
  const base = `http://127.0.0.1:${server.address().port}`
  const out = {
    base,
    endpoints: Object.fromEntries(
      Object.entries(ENDPOINTS).map(([k, v]) => [
        k,
        { target: `${base}/mcp/${k}`, tier: v.tier, purpose: v.purpose },
      ]),
    ),
    pid: process.pid,
  }
  // 先写临时文件再改名：读的一方看到这个文件时它已经写完。
  if (process.argv[2] !== undefined) {
    writeFileSync(`${process.argv[2]}.part`, JSON.stringify(out, null, 1))
    renameSync(`${process.argv[2]}.part`, process.argv[2])
  }
  console.log(JSON.stringify(out))
})
process.on('SIGTERM', () => server.close(() => process.exit(0)))
