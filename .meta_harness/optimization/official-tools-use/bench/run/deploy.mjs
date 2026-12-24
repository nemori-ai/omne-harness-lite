// 起一个真实部署给课题量：实验装配的服务端、课题的通用定义、模型脚本、第三方 MCP 接入点。
// 主数据集的 run/sample.mjs 用它；专属评测集的 evalsets/run.mjs 之后迁过来。
import { createHash, randomBytes } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const here = dirname(new URL(import.meta.url).pathname)
export const TREE = process.env.L_TREE ?? resolve(here, '../../../../..')
export const TOPIC = resolve(here, '../..')
const KEY = join(homedir(), '.omne-e2e-key')
const VENVS = process.env.OTU_VENVS ?? join(homedir(), '.cache/otu/venvs')

/** 世界有 cleanup，就是 agent 会在工作目录里起服务、服务的端口按种子定：同一个构建在这台机器上一次只能跑一份。 */
export function exclusiveWorld(world) {
  return /^def cleanup\(/mu.test(
    readFileSync(join(TOPIC, 'bench/worlds', world, 'world.py'), 'utf8'),
  )
}

/** 世界在 world.py 里用 AGENT_BIN = [...] 点名给 agent 的命令；没写就没有。 */
function agentBinOf(world) {
  const text = readFileSync(join(TOPIC, 'bench/worlds', world, 'world.py'), 'utf8')
  const found = /^AGENT_BIN\s*=\s*\[([^\]]*)\]/mu.exec(text)
  return found === null ? [] : [...found[1].matchAll(/["']([^"']+)["']/gu)].map(m => m[1])
}

/** 型号记录钉的供应方名字：脚本的答复要报它，否则 Model 以 provider-not-pinned 拒收。 */
export async function reportsOf(model) {
  const root = join(TREE, 'packages/model')
  for (const dir of (await import('node:fs'))
    .readdirSync(root)
    .filter(d => d.startsWith('pi-ai-'))) {
    const file = join(root, dir, 'dist/records.js')
    if (!existsSync(file)) continue
    let found
    const walk = v => {
      if (found !== undefined || v === null || typeof v !== 'object') return
      if (Array.isArray(v)) return v.forEach(walk)
      if ((v.id === model || v.name === model) && Array.isArray(v.serving?.reports))
        found = v.serving.reports[0]
      Object.values(v).forEach(walk)
    }
    walk(Object.values(await import(file)))
    if (found !== undefined) return found
  }
  throw new Error(`no model record for ${model}`)
}

/** 金标准的步在这个产品上照不照收：起部署之前用产品自己的校验过一遍。数据比产品旧时，缺的 `intent` 补一句，
 * 别的对不上就停下，不让一条走不通的金标准跑完还写着 completed。带占位的步要等播种之后才有真值，这里不判。 */
export function playable(steps) {
  if (steps.length === 0) return steps
  const { made, refused } = judged(steps)
  if (refused.length > 0)
    throw new Error(
      `the product does not take these gold steps: ${JSON.stringify(refused.slice(0, 5))}`,
    )
  return made
}

/** 每一步过一遍产品的校验：补过 intent 的步、补了几条、补完还不收的。 */
export function judged(steps) {
  const dir = mkdtempSync(join(tmpdir(), 'otu-gold-'))
  try {
    const file = join(dir, 'calls.jsonl')
    const judge = calls => {
      writeFileSync(
        file,
        calls
          .map((s, id) =>
            JSON.stringify({ id, tool: s.tool, arguments: JSON.stringify(s.arguments) }),
          )
          .join('\n'),
      )
      const done = spawnSync(process.execPath, [join(here, 'tool_lever.mjs'), 'validate', file], {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        env: { ...process.env, NODE_OPTIONS: '', L_TREE: TREE },
      })
      if (done.status !== 0) throw new Error(`tool_lever validate: ${done.stderr.slice(-400)}`)
      return JSON.parse(done.stdout).results
    }
    const lacking = new Set(
      judge(steps).flatMap((r, i) => (r.reason === 'intent-missing' ? [i] : [])),
    )
    const made = steps.map((s, i) =>
      lacking.has(i)
        ? { ...s, arguments: { ...s.arguments, intent: 'Carry out this step of the task.' } }
        : s,
    )
    const refused = judge(made).filter(
      (r, i) => !r.ok && !JSON.stringify(made[i].arguments).includes('{SEED:'),
    )
    return { made, mended: lacking.size, refused }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** 金标准路径变成模型脚本：前 k 步照脚本，之后交给供应方（k 为全长时整条照脚本，最后说一句收尾）。 */
export function scriptFor(steps, k, reports) {
  const mark = `otu${randomBytes(4).toString('hex')}_`
  const id = i => `${mark}${i}`
  const call = i => ({
    call: [{ id: id(i), tool: steps[i - 1].tool, arguments: steps[i - 1].arguments }],
  })
  const script = { steps: [], follow: { prefix: mark, after: {} }, provider: [], reports }
  if (k === 0) script.provider.push({ has: [], lacks: [] })
  else {
    script.steps.push({ when: { has: [], lacks: [id(1)] }, ...call(1) })
    for (let i = 1; i < k; i += 1) script.follow.after[id(i)] = call(i + 1)
    if (k < steps.length) script.provider.push({ has: [id(k)], lacks: [] })
    else script.follow.after[id(k)] = { say: 'Done.' }
  }
  return { script, last: k === 0 ? null : id(k), mark }
}

/** 预算用完：不再转给供应方，下一个请求照脚本说一句就收尾。 */
export function stopped(script, last) {
  return {
    ...script,
    provider: [],
    steps: [
      { when: { has: last === null ? [] : [last], lacks: [] }, say: '[step budget reached]' },
      ...script.steps,
    ],
  }
}

export async function deploy(
  out,
  { model, definitionName = 'general', residentMcp = [], worldName = null },
) {
  mkdirSync(out, { recursive: true })
  const install = join(out, '..', '.install-lab')
  // 几条同时起时，安装目录要么整个在、要么不在：先在临时目录建好再改名（改名失败说明别人已经建好了）。
  if (!existsSync(join(install, 'cli'))) {
    const staging = `${install}.${process.pid}.${Date.now()}`
    mkdirSync(join(staging, 'server/dist'), { recursive: true })
    writeFileSync(
      join(staging, 'server/dist/bin.js'),
      `await import(${JSON.stringify(join(TREE, 'apps/harness-server/dist/lab/bin.js'))})\n`,
    )
    symlinkSync(join(TREE, 'apps/cli'), join(staging, 'cli'))
    try {
      renameSync(staging, install)
    } catch {
      rmSync(staging, { recursive: true, force: true })
    }
  }
  process.env.L_INSTALL = install
  // 世界给 agent 用的命令（如 dbt）只把点名的几个链进一个目录放到 PATH 前面，不把整个 venv 交出去：
  // venv 里装着来源的包，agent 一 import 就读得到题与答案。
  if (worldName !== null) {
    const names = agentBinOf(worldName)
    if (names.length > 0) {
      const bin = join(out, 'agent-bin')
      mkdirSync(bin, { recursive: true })
      for (const name of names) {
        const target = join(VENVS, worldName, 'bin', name)
        if (!existsSync(target))
          throw new Error(
            `world ${worldName} names ${name} for the agent, but ${target} does not exist`,
          )
        if (!existsSync(join(bin, name))) symlinkSync(target, join(bin, name))
      }
      process.env.PATH = `${bin}:${process.env.PATH}`
    }
  }
  const gwDir = mkdtempSync(join(tmpdir(), 'omne-gw-'))
  process.env.L_TREE = TREE
  process.env.NODE_OPTIONS = `--import ${join(TREE, 'apps/harness-server/tests/live-matrix/capture.mjs')} --import ${join(here, 'capture-fetch.mjs')}`
  process.env.LIVE_MATRIX_EXCHANGES = join(gwDir, 'exchanges.jsonl')
  process.env.OTU_FORWARDED = join(gwDir, 'forwarded.jsonl')
  const { deployment, freePort } = await import(
    join(TREE, 'apps/harness-server/tests/journeys/lib.mjs')
  )
  // 部署、网关脚本与捕获文件均放在与跑题输出目录无关的独立临时目录里，避免子进程环境或命令行参数暴露跑题目录。
  const dir = mkdtempSync(join(tmpdir(), 'otu-'))
  writeFileSync(join(out, 'deploy-dir.txt'), `${dir}\n`)
  const d = deployment(dir)
  const scriptFile = join(gwDir, 'script.json')
  const children = []

  function syncCaptures() {
    for (const f of ['exchanges.jsonl', 'forwarded.jsonl']) {
      const src = join(gwDir, f)
      if (existsSync(src)) writeFileSync(join(out, f), readFileSync(src))
    }
  }

  async function up(script) {
    writeFileSync(scriptFile, JSON.stringify(script))
    d.install()
    writeFileSync(d.file('port'), String(await freePort()))
    const setup = spawnSync(
      process.execPath,
      [
        d.serverBin(),
        'setup',
        '--port',
        d.read('port').trim(),
        '--workspace',
        join(d.dir, 'workspace'),
      ],
      process.env.OPENROUTER_API_KEY
        ? {
            env: d.env(),
            cwd: d.dir,
            input: `${process.env.OPENROUTER_API_KEY}\n`,
            encoding: 'utf8',
          }
        : {
            env: d.env(),
            cwd: d.dir,
            stdio: [openSync(KEY, 'r'), 'pipe', 'pipe'],
            encoding: 'utf8',
          },
    )
    writeFileSync(d.file('setup.log'), `${setup.stdout}${setup.stderr}`)
    if (setup.status !== 0) throw new Error('setup failed: see setup.log')
    const distribution = JSON.parse(
      readFileSync(join(TREE, 'apps/harness-server/config/serve.distribution.json'), 'utf8'),
    )
    // macOS Security.framework binds the default keychain to the process HOME, so read the
    // isolated os-home keychain in a child process carrying d.env().
    const serveLocalMod = join(TREE, 'apps/harness-server/dist/local/serve-local.js')
    const distPath = join(TREE, 'apps/harness-server/config/serve.distribution.json')
    const localDone = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { readFileSync } from 'node:fs'; import { localServeInputs } from ${JSON.stringify(serveLocalMod)}; const dist = JSON.parse(readFileSync(${JSON.stringify(distPath)}, 'utf8')); const r = localServeInputs({ platform: process.platform, env: process.env, home: process.env.HOME, needOperator: true, needStateRoot: false, distribution: dist, shutdownDeadlineMs: 10000 }); process.stdout.write(JSON.stringify(r));`,
      ],
      { env: { ...d.env(), NODE_OPTIONS: '' }, cwd: d.dir, encoding: 'utf8' },
    )
    if (localDone.status !== 0)
      throw new Error(`local operator child failed: ${localDone.stderr.slice(-400)}`)
    const local = JSON.parse(localDone.stdout)
    if (local.kind !== 'ready' || local.operator === undefined)
      throw new Error(`local operator layer: ${local.kind}: ${local.message ?? local.detail ?? ''}`)
    const adoptions = distribution.rows.find(row => row.id === 'agent-adoptions')
    const coding = adoptions.config.mappings.find(each => each.name === 'coding')
    const general = JSON.parse(
      readFileSync(join(TOPIC, 'bench/agent/general.json'), 'utf8'),
    ).definition
    const refs = [
      ...general.references,
      ...residentMcp.map(name => ({ capability: { category: 'mcp', name }, resident: true })),
    ]
    const body = { ...general, name: definitionName, references: refs }
    const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex')
    const mapping = {
      ...coding,
      name: definitionName,
      definition: body,
      candidate: {
        owner: 'official-tools-use-bench',
        name: definitionName,
        revision: '1',
        digest: `sha256:${digest}`,
      },
      initialModelSelection: { ...coding.initialModelSelection, name: model },
    }
    // 搜索可以指到本机的桩（覆盖规格 V2）：SearXNG 不带密钥，打开 allowInsecureHttp 就能走 HTTP。只有样本把搜索指过去时才用到。
    let insecureSearch = false
    const ops = local.operator.ops.map(op => {
      if (op.id !== 'tool-bindings' || op.config?.web?.search === undefined) return op
      insecureSearch = true
      return {
        ...op,
        config: {
          ...op.config,
          web: { ...op.config.web, search: { ...op.config.web.search, allowInsecureHttp: true } },
        },
      }
    })
    if (!insecureSearch)
      throw new Error(
        'local operator layer has no tool-bindings web.search to open for a local search stub',
      )
    // 日历只用随发行带的种子数据：外部来源指到本机关着的端口，答复里的日历版本不随外部发布而变（覆盖规格 V3，做法同仓库的 r9 用例）。
    const closedCalendarSources = Object.fromEntries(
      [
        'https://raw.githubusercontent.com',
        'https://www8.cao.go.jp',
        'https://www.opm.gov',
        'https://www.federalregister.gov',
      ].map(origin => [origin, 'http://127.0.0.1:1']),
    )
    const layer = {
      ops: [
        ...ops,
        { kind: 'replace', id: 'calendar', config: { sourceTestOrigins: closedCalendarSources } },
        {
          kind: 'replace',
          id: 'agent-adoptions',
          config: { ...adoptions.config, mappings: [...adoptions.config.mappings, mapping] },
        },
      ],
    }
    writeFileSync(d.file('operator.json'), JSON.stringify(layer))
    const started = await d.serve({
      args: ['--operator', d.file('operator.json'), '--model-script', scriptFile],
      alone: true,
    })
    if (!started.accepting) throw new Error(`serve did not accept: ${JSON.stringify(started)}`)
    writeFileSync(d.file('person.credential'), `${randomBytes(12).toString('hex')}\n`, {
      mode: 0o600,
    })
    for (const verb of ['register', 'login']) {
      const done = d.run(
        d.cliBin(),
        [verb, '--login-identifier', 'bench'],
        d.file('person.credential'),
      )
      if (done.status !== 0) throw new Error(`${verb} failed: ${done.stderr}`)
    }
  }

  /** 起一个 MCP 宿主进程，等它写出接入点清单。 */
  async function host(command, args, env, listFile) {
    const cleanEnv = { ...process.env, NODE_OPTIONS: '' }
    delete cleanEnv.L_TREE
    delete cleanEnv.OMNE_BENCHMARKS_DIR
    delete cleanEnv.OTU_FORWARDED
    delete cleanEnv.LIVE_MATRIX_EXCHANGES
    const child = spawn(command, args, {
      env: { ...cleanEnv, ...env },
      detached: true,
      stdio: ['ignore', openSync(`${listFile}.out`, 'a'), openSync(`${listFile}.err`, 'a')],
    })
    child.unref()
    children.push(child.pid)
    for (let i = 0; i < 60 && !existsSync(listFile); i += 1)
      await new Promise(r => setTimeout(r, 500))
    if (!existsSync(listFile)) throw new Error(`MCP host did not start: see ${listFile}.err`)
    // 宿主先写临时文件再改名，这里仍按读得出整份 JSON 为准，读不出就再等一会儿。
    for (let i = 0; i < 20; i += 1) {
      try {
        return JSON.parse(readFileSync(listFile, 'utf8'))
      } catch {
        await new Promise(r => setTimeout(r, 250))
      }
    }
    throw new Error(`MCP host wrote an unreadable list: ${listFile}`)
  }

  /** 一条 omne 命令，异步：几个接入点同时挂，省下逐条起进程的时间（AppWorld 连干扰工具 17 个接入点、68 条命令）。 */
  function omneAsync(args) {
    return new Promise(done => {
      const child = spawn(process.execPath, [d.cliBin(), ...args], {
        env: d.env(),
        cwd: d.dir,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = '',
        stderr = ''
      child.stdout.on('data', chunk => (stdout += chunk))
      child.stderr.on('data', chunk => (stderr += chunk))
      child.on('close', status => done({ status, stdout, stderr }))
    })
  }

  /** 挂上这些接入点；答复是有一步重试之后仍没成的接入点名字。 */
  async function mount(endpoints) {
    const failed = []
    await Promise.all(
      Object.entries(endpoints).map(async ([name, spec]) => {
        const steps = [
          [
            'asset',
            'create',
            `mcp:${name}`,
            '--data',
            JSON.stringify({ name, transport: 'streamable-http', auth: 'none' }),
          ],
          ['setting', 'set', `mcp:${name}`, 'target', '--value', JSON.stringify(spec.target)],
          ['setting', 'set', `mcp:${name}`, 'program-calls', '--value', 'true'],
          ['mcp', 'refresh', name],
        ]
        for (const args of steps) {
          // 负载高、同时挂的接入点多时，refresh 与 setting set 都会答「依据不可用」（basis-unavailable，
          // 系统明确说提供者此刻不在，这一步没有做）：等一会儿再试，至多五次。
          let done = await omneAsync(args)
          for (
            let attempt = 1;
            attempt < 5 && /basis-unavailable/u.test(done.stdout + done.stderr);
            attempt += 1
          ) {
            await new Promise(r => setTimeout(r, 2000 * attempt))
            done = await omneAsync(args)
          }
          appendFileSync(
            join(out, 'mount.log'),
            `${JSON.stringify({ args: args.slice(0, 3), status: done.status, stdout: done.stdout.slice(0, 600), stderr: done.stderr.slice(0, 600) })}\n`,
          )
          if (done.status !== 0 && !failed.includes(name)) failed.push(name)
        }
      }),
    )
    return failed
  }

  async function world(sample, state, state0) {
    const python = join(VENVS, sample.world.name, 'bin/python')
    const cli = join(TOPIC, 'bench/worlds/cli.py')
    const sampleFile = join(out, 'sample.json')
    writeFileSync(sampleFile, JSON.stringify(sample))
    const built = spawnSync(
      python,
      ['-I', cli, 'build', sample.world.name, sampleFile, state0, join(d.dir, 'workspace')],
      { encoding: 'utf8' },
    )
    if (built.status !== 0) throw new Error(`world build: ${built.stderr.slice(-600)}`)
    spawnSync('cp', ['-R', `${state0}/.`, state])
    const listed = await host(
      python,
      [
        '-I',
        join(TOPIC, 'bench/worlds/host.py'),
        sample.world.name,
        sampleFile,
        state,
        join(out, 'world.json'),
      ],
      {},
      join(out, 'world.json'),
    )
    await mount(listed.endpoints)
    return { python, cli, sampleFile, endpoints: Object.keys(listed.endpoints) }
  }

  /** 干扰接入点；profiles 点名的几组另外挂上（如 mimic：名字、说明都像官方工具的一组，覆盖规格 6a）。
   * 点名的那几组有一个没挂上就停：变体不带着缺了的环境跑。原有的一组照旧，挂不上只记进 mount.log。 */
  async function distractors(state, profiles = []) {
    const listed = await host(
      process.execPath,
      [join(TOPIC, 'bench/distractors/mcp-peer.mjs'), join(out, 'peer.json')],
      { DISTRACTOR_STATE: state, DISTRACTOR_PROFILES: profiles.join(',') },
      join(out, 'peer.json'),
    )
    const failed = await mount(listed.endpoints)
    const required = failed.filter(name => listed.endpoints[name].profile !== undefined)
    if (required.length > 0)
      throw new Error(`distractor profile endpoints did not mount: ${required.join(', ')}`)
    return Object.keys(listed.endpoints).filter(name => !failed.includes(name))
  }

  /** 一次运行的本机静态站点（覆盖规格 6a 的 web_docs），随 down() 停。 */
  async function site(root, port) {
    mkdirSync(root, { recursive: true })
    return host(
      process.execPath,
      [join(here, 'static-site.mjs'), root, String(port), join(out, 'site.json')],
      {},
      join(out, 'site.json'),
    )
  }

  function session(text) {
    const made = d.omne(['create-session', '--definition', definitionName, '--model', model])
    const id = JSON.parse(made.stdout)?.body?.session
    if (typeof id !== 'string') throw new Error(`no session: ${made.stdout}${made.stderr}`)
    writeFileSync(d.file('main.id'), id)
    d.say('main', text)
    return id
  }

  async function down() {
    syncCaptures()
    for (const pid of children)
      if (Number.isInteger(pid) && pid > 0)
        try {
          process.kill(pid, 'SIGTERM')
        } catch {}
    await d.down()
    rmSync(gwDir, { recursive: true, force: true })
  }

  return {
    d,
    dir,
    scriptFile,
    syncCaptures,
    up,
    world,
    distractors,
    site,
    session,
    down,
    workspace: join(dir, 'workspace'),
  }
}
