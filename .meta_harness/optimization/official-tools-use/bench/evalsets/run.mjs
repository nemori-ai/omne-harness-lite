// 专属评测集的跑题脚本：一道题起一个真实部署，用课题的通用定义跑一次会话，判分。
//
// 用法（在仓库根，先 pnpm run build）：
//   node .meta_harness/optimization/official-tools-use/bench/evalsets/run.mjs \
//     --items <题目.jsonl> --id <题号> --model <型号> --out <目录> [--tenant-skills <目录>] [--minutes 12]
//
// 真实模型经 OpenRouter，密钥由仓库的旅程库从 ~/.omne-e2e-key 经文件描述符交给 setup，不读进本进程。
// 每次模型请求经捕获器原样记进 <out>/exchanges.jsonl（apps/harness-server/tests/live-matrix/capture.mjs）。
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const here = dirname(new URL(import.meta.url).pathname)
const TREE = process.env.L_TREE ?? resolve(here, '../../../../..')
const TOPIC = resolve(here, '../..')
const { values: opt } = parseArgs({
  options: {
    items: { type: 'string' },
    id: { type: 'string' },
    model: { type: 'string' },
    out: { type: 'string' },
    'tenant-skills': { type: 'string' },
    minutes: { type: 'string', default: '12' },
  },
})
const OUT = resolve(opt.out)
mkdirSync(OUT, { recursive: true })
const item = readFileSync(opt.items, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map(line => JSON.parse(line))
  .find(each => each.id === opt.id)
if (item === undefined) throw new Error(`no item ${opt.id} in ${opt.items}`)

// 共享一次安装：软链接到已构建的工作树成员，旅程库见到 server 与 cli 就不再部署。
const INSTALL = join(OUT, '..', '.install')
if (!existsSync(join(INSTALL, 'server'))) {
  mkdirSync(INSTALL, { recursive: true })
  symlinkSync(join(TREE, 'apps/harness-server'), join(INSTALL, 'server'))
  symlinkSync(join(TREE, 'apps/cli'), join(INSTALL, 'cli'))
}
process.env.L_INSTALL = INSTALL
process.env.L_TREE = TREE
// 捕获器进服务进程：经 NODE_OPTIONS 带给它启动的子进程。CLI 不访问 OpenRouter，不受影响。
process.env.NODE_OPTIONS = `--import ${join(TREE, 'apps/harness-server/tests/live-matrix/capture.mjs')}`
process.env.LIVE_MATRIX_EXCHANGES = join(OUT, 'exchanges.jsonl')

const { deployment, freePort } = await import(join(TREE, 'apps/harness-server/tests/journeys/lib.mjs'))
const d = deployment(join(OUT, 'deploy'))
const KEY = join(homedir(), '.omne-e2e-key')
const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// 课题定义：一条照 coding 抄的 mapping，换上 general 的定义与独立的 candidate。
function mappingFor(coding, definition, name, residentMcp) {
  const refs = [
    ...definition.references,
    ...residentMcp.map(endpoint => ({ capability: { category: 'mcp', name: endpoint }, resident: true })),
  ]
  const body = { ...definition, name, references: refs }
  const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex')
  return {
    ...coding,
    name,
    candidate: { owner: 'official-tools-use-bench', name, revision: '1', digest: `sha256:${digest}` },
    initialModelSelection: { ...coding.initialModelSelection, name: opt.model },
    definition: body,
  }
}

async function up(residentMcp) {
  d.install()
  if (d.read('port') === '') writeFileSync(d.file('port'), String(await freePort()))
  const setup = spawnSync(
    process.execPath,
    [d.serverBin(), 'setup', '--port', d.read('port').trim(), '--workspace', join(d.dir, 'workspace')],
    { env: d.env(), cwd: d.dir, stdio: [openSync(KEY, 'r'), 'pipe', 'pipe'], encoding: 'utf8' },
  )
  writeFileSync(d.file('setup.log'), `${setup.stdout}${setup.stderr}`)
  if (setup.status !== 0) throw new Error('setup failed: see setup.log')

  const distribution = JSON.parse(readFileSync(join(TREE, 'apps/harness-server/config/serve.distribution.json'), 'utf8'))
  const { localServeInputs } = await import(join(TREE, 'apps/harness-server/dist/local/serve-local.js'))
  const local = localServeInputs({
    platform: process.platform,
    env: d.env(),
    home: join(d.dir, 'os-home'),
    needOperator: true,
    needStateRoot: false,
    distribution,
    shutdownDeadlineMs: 10_000,
  })
  if (local.kind !== 'ready' || local.operator === undefined) throw new Error(`local operator layer: ${local.kind}`)
  const adoptions = distribution.rows.find(row => row.id === 'agent-adoptions')
  const coding = adoptions.config.mappings.find(each => each.name === 'coding')
  const general = JSON.parse(readFileSync(join(TOPIC, 'bench/agent/general.json'), 'utf8')).definition
  const config = {
    ...adoptions.config,
    mappings: [
      ...adoptions.config.mappings,
      mappingFor(coding, general, 'general', []),
      mappingFor(coding, general, 'general-crowded', residentMcp),
    ],
  }
  if (local.operator.ops.some(op => op.id === 'agent-adoptions')) throw new Error('local layer already replaces agent-adoptions')
  const layer = { ops: [...local.operator.ops, { kind: 'replace', id: 'agent-adoptions', config }] }
  writeFileSync(d.file('operator.json'), `${JSON.stringify(layer, null, 2)}\n`)

  const started = await d.serve({ args: ['--operator', d.file('operator.json')] })
  if (!started.accepting) throw new Error(`serve did not accept: ${JSON.stringify(started)}; see ${d.file('serve.err')}`)
  writeFileSync(d.file('person.credential'), `${Math.random().toString(36).slice(2)}${Date.now()}\n`, { mode: 0o600 })
  for (const verb of ['register', 'login']) {
    const done = d.run(d.cliBin(), [verb, '--login-identifier', 'bench'], d.file('person.credential'))
    if (done.status !== 0) throw new Error(`${verb} failed: ${done.stderr}`)
  }
}

// 第三方工具：一个进程按路径服务全部接入点，逐个登记成租户的 MCP 资产。
async function mountMcp() {
  const state = join(OUT, 'state')
  spawn(process.execPath, [join(TOPIC, 'bench/distractors/mcp-peer.mjs'), join(OUT, 'peer.json')], {
    env: { ...process.env, NODE_OPTIONS: '', DISTRACTOR_STATE: state },
    detached: true,
    stdio: ['ignore', openSync(join(OUT, 'peer.out'), 'a'), openSync(join(OUT, 'peer.err'), 'a')],
  }).unref()
  for (let i = 0; i < 30 && !existsSync(join(OUT, 'peer.json')); i += 1) await new Promise(r => setTimeout(r, 500))
  const peer = JSON.parse(readFileSync(join(OUT, 'peer.json'), 'utf8'))
  for (const [name, spec] of Object.entries(peer.endpoints)) {
    d.omne(['asset', 'create', `mcp:${name}`, '--data', JSON.stringify({ name, transport: 'streamable-http', auth: 'none' })])
    d.omne(['setting', 'set', `mcp:${name}`, 'target', '--value', JSON.stringify(spec.target)])
    d.omne(['setting', 'set', `mcp:${name}`, 'program-calls', '--value', 'true'])
    d.omne(['mcp', 'refresh', name])
  }
  return peer
}

function seedWorkspace() {
  const ws = join(d.dir, 'workspace')
  const start = {}
  for (const [path, value] of Object.entries(item.workspace ?? {})) {
    let text = value
    const range = /^@generated:skus-(\d+)-(\d+)$/u.exec(value)
    if (range !== null)
      text = `${Array.from({ length: Number(range[2]) - Number(range[1]) + 1 }, (_, i) => `SKU-${String(Number(range[1]) + i).padStart(4, '0')}`).join('\n')}\n`
    mkdirSync(dirname(join(ws, path)), { recursive: true })
    writeFileSync(join(ws, path), text)
    start[path] = text
  }
  for (const [name, body] of Object.entries(item.workspace_agents ?? {})) {
    mkdirSync(join(ws, '.omne/agents', name), { recursive: true })
    writeFileSync(join(ws, '.omne/agents', name, 'AGENT.md'), body)
  }
  return start
}

const started = Date.now()
const assembly = item.assembly ?? 'search'
await up(assembly === 'resident-crowded' ? ['docs-store', 'currency'] : [])
const peer = await mountMcp()
for (const skill of item.tenant_skills ?? [])
  d.omne(['asset', 'create', `skill:${skill}`, '--dir', join(resolve(opt['tenant-skills']), skill)])
const start = seedWorkspace()
const definition = assembly === 'resident-crowded' ? 'general-crowded' : 'general'
const made = d.omne(['create-session', '--definition', definition, '--model', opt.model])
const session = json(made.stdout)?.body?.session
if (typeof session !== 'string') throw new Error(`no session: ${made.stdout}${made.stderr}`)
writeFileSync(d.file('main.id'), session)
d.say('main', item.instruction)
const waited = await d.wait('main', 1, Number(opt.minutes))
await d.down()
try {
  process.kill(peer.pid, 'SIGTERM')
} catch {}

// 判分交给 judge.py：只读工作目录、第三方状态目录与捕获下的全部请求。
writeFileSync(join(OUT, 'start.json'), JSON.stringify(start))
writeFileSync(join(OUT, 'item.json'), JSON.stringify(item))
const judged = spawnSync('python3', ['-I', join(here, 'judge.py'), join(OUT, 'item.json'), join(d.dir, 'workspace'), join(OUT, 'state'), join(OUT, 'exchanges.jsonl'), join(OUT, 'start.json')], { encoding: 'utf8' })
const reading = json(judged.stdout)
const result = { id: item.id, model: opt.model, assembly, waited, seconds: Math.round((Date.now() - started) / 1000), reading, judgeError: judged.stderr.slice(-400) || undefined }
writeFileSync(join(OUT, 'result.json'), `${JSON.stringify(result, null, 1)}\n`)
console.log(JSON.stringify(result))
