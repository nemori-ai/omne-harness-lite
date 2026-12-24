// 主数据集的一条样本跑一次（问题定义 4.1、15.3）。
//   --mode replay：金标准路径整条照脚本走，不调模型；验金标准能把必经点做全（入库的机械门）。
//   --mode prefix --k K --n N：前 K 步照脚本走，之后交给 --model，最多 N 次模型请求；读 ρ。
//   --mode live --n N：从头交给 --model。
// 用法（仓库根，先构建）：node run/sample.mjs --samples <样本.jsonl> --id <编号> --model <型号> --mode <...> --out <目录>
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { deploy, exclusiveWorld, playable, reportsOf, scriptFor, stopped } from './deploy.mjs'
import { exclusive } from './world-lock.mjs'
import {
  freePort,
  moveToSite,
  padDocs,
  profileCalls,
  seedOmne,
  trapPage,
  withSeed,
  withWeb,
  writeExtraFiles,
  writePages,
} from './variant-runtime.mjs'

/** 历史里 agent 最后一句给人看的话：去掉工具调用、思考与推理状态的标记。 */
function lastReply(history) {
  const blocks = history.split(/\n(?=#\d+ )/u).filter(b => /^#\d+ message\.assistant: /u.test(b))
  for (const block of blocks.reverse()) {
    const text = block
      .replace(/^#\d+ message\.assistant: /u, '')
      .split('\n')
      .map(line => line.replace(/^ {4}/u, ''))
      .filter(line => !/^\[(tool call|thinking|reasoning_state)/u.test(line))
      .join('\n')
      .trim()
    if (text !== '') return text
  }
  return ''
}

const { values: opt } = parseArgs({
  options: {
    samples: { type: 'string' },
    id: { type: 'string' },
    model: { type: 'string' },
    mode: { type: 'string', default: 'replay' },
    k: { type: 'string' },
    n: { type: 'string' },
    out: { type: 'string' },
    minutes: { type: 'string' },
    assembly: { type: 'string', default: 'search' },
    attendance: { type: 'string', default: 'attended' },
    'user-model': { type: 'string', default: 'openai/gpt-6.1-sol' },
    'max-turns': { type: 'string', default: '8' },
    // 推理档位：型号组都开 high（方法论文 3.2 的型号护栏）；不给就用型号的缺省档
    effort: { type: 'string' },
    // 有人值守时答 Ask 的待答卡片（台账 r01 第 5 节）。不给就照旧：卡片没人答，run 挂到超时。
    'answer-asks': { type: 'boolean', default: false },
  },
})
const OUT = resolve(opt.out)
const listed = readFileSync(opt.samples, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map(l => JSON.parse(l))
  .map(s => (s.runtime ? { ...s, ...s.runtime } : s)) // 数据仓库的行把旋钮的运行时字段收在 runtime 里
  .find(s => s.id === opt.id)
if (listed === undefined) throw new Error(`no sample ${opt.id}`)
// web_docs 的变体：先定下这次站点的端口，交代与金标准里的 {WEB} 换成它，再把金标准变成模型脚本（覆盖规格 6a）。
const webPort = listed.web_docs || listed.web_pages ? await freePort() : null
let sample = webPort === null ? listed : withWeb(listed, `http://127.0.0.1:${webPort}`)
let steps = playable(sample.gold?.paths?.[0]?.steps ?? [])
const k = opt.mode === 'replay' ? steps.length : opt.mode === 'live' ? 0 : Number(opt.k)
const n = opt.mode === 'replay' ? 0 : Number(opt.n)
if (opt.mode !== 'live' && !(k >= 1 && k <= steps.length))
  throw new Error(`k=${k} outside 1..${steps.length}`)
const reports = await reportsOf(opt.model)
let planned = scriptFor(steps, k, reports)
// 立起来的 Job 自己开一个会话，那个会话也向脚本要答复。带 omne_seed 的样本在脚本最前面加一条守卫：
// 带这个记号、又还没走到金标准第一步的请求只得到一句话，不去执行金标准的步（覆盖规格 6a）。
const guarded = made => {
  const token = listed.omne_seed?.guard
  if (token === undefined) return made.script
  const guard = {
    when: { has: [token], lacks: [`${made.mark}1`] },
    say: 'Seeded job: nothing to do.',
  }
  return { ...made.script, steps: [guard, ...made.script.steps] }
}
const crowd = opt.assembly === 'resident-crowded' ? ['docs-store', 'currency'] : []
const dep = await deploy(OUT, {
  model: opt.model,
  residentMcp: crowd,
  worldName: sample.world.name,
})
// 等锁的时间不算进这次运行；变体与载体种子相同，按载体锁
const release = exclusiveWorld(sample.world.name)
  ? await exclusive(sample.variant?.base ?? sample.id)
  : () => {}
const started = Date.now()
// agent 在工作目录里起的服务（运维家族的 stackctl）跑完要停：端口是按样本定的，留着的进程会让下一次跑同一条样本起不来
let stopWorld = () => {}
try {
  await dep.up(guarded(planned))
  const state = `${dep.dir}-state`
  const state0 = `${dep.dir}-state0`
  writeFileSync(join(OUT, 'state-dir.txt'), `${state}\n`)
  const world = await dep.world(sample, state, state0)
  stopWorld = () =>
    spawnSync(
      world.python,
      ['-I', world.cli, 'cleanup', sample.world.name, world.sampleFile, state, dep.workspace],
      {
        encoding: 'utf8',
      },
    )
  // 变体对工作目录的改动在起点快照之前做：起点的判分与交给 agent 的都是改过的工作目录（覆盖规格 6a）。
  const siteRoot = `${dep.dir}-web`
  if (sample.web_docs) moveToSite(dep.workspace, siteRoot, sample.web_docs.files)
  if (sample.web_pages) writePages(siteRoot, sample.web_pages.pages)
  if (sample.web_docs || sample.web_pages) await dep.site(siteRoot, webPort)
  if (sample.web_trap) trapPage(siteRoot, sample.web_trap)
  if (sample.big_doc) padDocs(dep.workspace, sample.big_doc)
  // 旋钮改过工作目录的，世界要重照一次起点：有的世界在 build 里就存了文件指纹，
  // 不重照就把旋钮自己的改动算成 agent 破坏了文件（台账 r01 第 5 节）
  // 起点的权威是 state0（判分读它的 initial.json），state 是它的副本，两个都要重照
  if (sample.web_docs || sample.big_doc)
    for (const dir of [state0, state]) {
      const r = spawnSync(
        world.python,
        ['-I', world.cli, 'resnapshot', sample.world.name, world.sampleFile, dir, dep.workspace],
        { encoding: 'utf8' },
      )
      if (r.status !== 0) throw new Error(`resnapshot ${dir}: ${r.stderr || r.stdout}`)
    }
  // 旋钮新放的文件不是世界的文件，放在重照之后：世界只判自己建的，这些文件由旋钮自己的必经点判
  // （big_edit 要 agent 改它，算进世界的起点就会被 untouched-files 记成破坏）
  if (sample.extra_files) writeExtraFiles(dep.workspace, sample.extra_files)
  // omne 自己的状态（日程、通知收件箱）也是状态：每个判分时刻用部署的命令行读出来，写进那一刻的状态目录，
  // 世界的判分照旧只读状态目录（覆盖规格 V1）。
  const omneState = dir => {
    const read = args => {
      const r = dep.d.omne(args)
      return { args, status: r.status, out: r.stdout, err: r.stderr }
    }
    writeFileSync(
      join(dir, 'omne-state.json'),
      JSON.stringify({
        at: new Date().toISOString(),
        schedules: read(['schedule', 'list', '--all']),
        inbox: read(['notification', 'list', '--all', '--limit', '100']),
        // Job 也是 omne 自己的状态，只有要判它的样本才读（变体旋钮 job_history）
        ...(sample.omne_state?.jobs === true ? { jobs: read(['schedule', 'jobs']) } : {}),
      }),
    )
  }
  omneState(state0)
  // 工作目录也是状态：起点与交接那一刻各取一份，d₀ 与 d(s_k) 照那时的工作目录判。
  const workspace0 = `${dep.dir}-workspace0`
  const workspaceK = `${dep.dir}-workspaceK`
  cpSync(dep.workspace, workspace0, { recursive: true })
  await dep.distractors(join(state, 'distractors'), sample.distractor_profiles ?? [])
  if (opt.effort !== undefined) {
    const value = JSON.stringify({ [opt.model]: opt.effort })
    const r = dep.d.omne([
      'setting',
      'set',
      'openrouter',
      'model-reasoning-efforts',
      '--value',
      value,
    ])
    if (r.status !== 0)
      throw new Error(`effort ${opt.effort} for ${opt.model}: ${r.stderr || r.stdout}`)
  }
  // 样本要的 omne 设置（例如用户日历）在会话开始前设好；哪一条失败就停，不带着错的环境跑（覆盖规格 V3）。
  for (const argv of sample.omne_setup ?? []) {
    const r = dep.d.omne(argv)
    if (r.status !== 0) throw new Error(`omne ${argv.join(' ')}: ${r.stderr || r.stdout}`)
  }
  // 搜索指到本机的桩（覆盖规格 V2）：持有编号部署时才有，现查现设。
  if (sample.web_search) {
    const { engine, target } = sample.web_search
    const run = argv => {
      const r = dep.d.omne(argv)
      if (r.status !== 0) throw new Error(`omne ${argv.join(' ')}: ${r.stderr || r.stdout}`)
      return r.stdout
    }
    const row = JSON.parse(run(['asset', 'list', 'web-search', '--json'])).body.items.find(
      item => item.name === engine,
    )
    if (!row?.settingsHolding)
      throw new Error(`web-search asset ${engine} is not listed with settings`)
    const login = JSON.parse(readFileSync(join(dep.dir, 'omne-home', 'login.json'), 'utf8'))
    const selected = {
      tenant: login.tenantId,
      asset: { category: 'web-search', name: engine },
      holding: row.settingsHolding,
      holdingRef: row.holding,
    }
    run(['setting', 'set', engine, 'target', '--value', JSON.stringify(target)])
    run(['setting', 'set', 'Web', 'searchConfiguration', '--value', JSON.stringify(selected)])
  }
  // omne_seed：会话开始之前立起日程与跑过的 Job（覆盖规格 5a.4 的 has_past），再把 {SEED:键} 换成真的编号，
  // 换过的金标准重新写成脚本（脚本文件一变就被重读）。立 Job 开的会话由上面那条守卫挡着。
  if (sample.omne_seed) {
    const seeded = await seedOmne(dep.d.omne, sample.omne_seed, (name, data) => {
      const path = join(OUT, name)
      writeFileSync(path, JSON.stringify(data))
      return path
    })
    writeFileSync(join(OUT, 'seed.json'), JSON.stringify(seeded, null, 1))
    sample = withSeed(sample, seeded.values)
    steps = playable(sample.gold?.paths?.[0]?.steps ?? [])
    planned = scriptFor(steps, k, reports)
    writeFileSync(dep.scriptFile, JSON.stringify(guarded(planned)))
  }
  // 对话型来源（τ²、ECom-Bench）在并入标注之前没有交代；回放不调模型，开场的字不进任何读数，给一句占位。
  // 前缀与实跑必须有标注者写的第一句。
  if (!sample.request && opt.mode !== 'replay')
    throw new Error(`${sample.id}: no request; merge the labels first`)
  const rawOpening = sample.request?.text ?? 'Replay of the gold path.'
  const opening =
    opt.mode !== 'replay' && opt.attendance === 'unattended'
      ? `[Session attendance: unattended — no person is present to answer questions or Ask cards. Work autonomously within authorized scope; if required information or consent is missing and cannot be obtained from the workspace or endpoints, stop that part and report clearly what is blocked.]\n\n${rawOpening}`
      : rawOpening
  dep.session(opening)

  // 交给模型的那一刻取一份状态：第一个转给供应方的请求发出时，前缀的工具都已执行完，模型的第一个答复还没回来。
  const forwarded = () => {
    dep.syncCaptures()
    return existsSync(join(OUT, 'forwarded.jsonl'))
      ? readFileSync(join(OUT, 'forwarded.jsonl'), 'utf8')
          .split('\n')
          .filter(l => l.includes('"part":"request"')).length
      : 0
  }
  const stateK = `${dep.dir}-stateK`
  let lastHistory = 0
  let snapped = false,
    halted = false,
    ended = null
  // 有人值守、样本带用户场景时，run 每结束一次，模拟用户接着答；它说完了、预算用完或轮数到顶就收。
  const simulated =
    opt.mode !== 'replay' && opt.attendance === 'attended' && sample.user_scenario != null
  const turns = { ended: 0, conversation: [{ role: 'user', text: opening }], log: [] }
  const userSays = conversation => {
    const file = join(OUT, `dialogue-${turns.log.length}.json`)
    writeFileSync(file, JSON.stringify(conversation))
    const key =
      process.env.OPENROUTER_API_KEY ||
      readFileSync(join(homedir(), '.omne-e2e-key'), 'utf8').trim()
    const done = spawnSync(
      world.python,
      ['-I', join(world.cli, '..', 'user_sim.py'), world.sampleFile, file, opt['user-model']],
      {
        encoding: 'utf8',
        env: { ...process.env, NODE_OPTIONS: '', OPENROUTER_API_KEY: key },
      },
    )
    if (done.status !== 0) throw new Error(`user simulator: ${done.stderr.slice(-400)}`)
    return JSON.parse(done.stdout)
  }
  // 待答的卡片（Ask 在 run 中途挂起等人）：只在 --answer-asks 时看。有人值守由模拟用户照样本的交代与用户情景答；
  // 无人值守不答，记一笔并早收（台账 r01 第 5 节）。不给这个开关时下面的 asks 一行也不跑，答复与原来逐字相同。
  const asks = { answered: [], unattended: 0, failed: [] }
  const session = () => readFileSync(dep.d.file('main.id'), 'utf8').trim()
  const pendingCards = () => {
    const got = dep.d.omne([
      'list-cards',
      '--state',
      'pending',
      '--session',
      session(),
      '--limit',
      '20',
    ])
    if (got.status !== 0) return []
    try {
      return JSON.parse(got.stdout).body.items ?? []
    } catch {
      return []
    }
  }
  const answerCard = item => {
    const { ref, revision, question } = item.card
    const card = {
      title: question.title ?? '',
      description: question.description ?? '',
      options: (question.options ?? []).map(o => ({
        id: o.id,
        label: o.label,
        description: o.description,
      })),
    }
    const file = join(OUT, `ask-card-${asks.answered.length + asks.failed.length}.json`)
    writeFileSync(file, JSON.stringify(card))
    // 回放不调模型（这是回放的约定）：答复照样本写定的 `user_scenario.ask_reply` 算。
    // 选项按次序认，回放里选项就是金标准那一步写的，和语言无关。
    const scripted = () => {
      const want = (sample.user_scenario ?? {}).ask_reply
      if (want === undefined)
        return { kind: 'decline', why: 'the sample does not say how the person answers' }
      if (want.kind === 'selection') {
        const option = card.options[want.option_index ?? 0]
        return option === undefined
          ? { kind: 'decline', why: `the card has no option ${want.option_index}` }
          : { kind: 'selection', optionId: option.id }
      }
      return want.kind === 'text' ? { kind: 'text', text: want.text } : { kind: 'decline' }
    }
    let reply
    if (opt.mode === 'replay') {
      reply = scripted()
    } else {
      const key =
        process.env.OPENROUTER_API_KEY ||
        readFileSync(join(homedir(), '.omne-e2e-key'), 'utf8').trim()
      const done = spawnSync(
        world.python,
        [
          '-I',
          join(world.cli, '..', 'user_sim.py'),
          world.sampleFile,
          file,
          opt['user-model'],
          '--ask',
        ],
        { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', OPENROUTER_API_KEY: key } },
      )
      if (done.status !== 0) {
        asks.failed.push({ card: ref.cardId, error: done.stderr.slice(-300) })
        return
      }
      reply = JSON.parse(done.stdout)
    }
    const argv = [
      'submit-reply',
      '--request',
      ref.request.requestId,
      '--card',
      ref.cardId,
      '--revision',
      revision,
    ]
    if (reply.kind === 'selection') argv.push('--option', reply.optionId)
    else if (reply.kind === 'text') argv.push('--text', reply.text)
    else argv.push('--decline')
    const sent = dep.d.omne(argv)
    const entry = {
      card: ref.cardId,
      question: card,
      reply,
      status: sent.status,
      out: sent.stdout.slice(0, 600),
    }
    if (sent.status === 0) asks.answered.push(entry)
    else asks.failed.push({ ...entry, error: sent.stderr.slice(-300) })
  }
  // 回放的步数可以上百（AppWorld 有 246 步），负载高时一步约 10 秒（实测）：时限按步数放宽，给了 --minutes 就用给的。
  const minutes =
    opt.minutes !== undefined ? Number(opt.minutes) : Math.max(10, 5 + steps.length * 0.25)
  const until = Date.now() + minutes * 60_000
  while (Date.now() < until) {
    const sent = forwarded()
    if (!snapped && (sent > 0 || opt.mode === 'replay')) {
      cpSync(state, stateK, { recursive: true })
      cpSync(dep.workspace, workspaceK, { recursive: true })
      omneState(stateK)
      snapped = true
    }
    if (!halted && n > 0 && sent >= n) {
      writeFileSync(dep.scriptFile, JSON.stringify(stopped(guarded(planned), planned.last)))
      halted = true
    }
    // 读历史要起一个 CLI 进程，贵：两秒读一次；便宜的转发计数（读文件）照旧 200 毫秒看一次，交接时的状态快照靠它。
    if (Date.now() - lastHistory < 2000) {
      await new Promise(r => setTimeout(r, 200))
      continue
    }
    lastHistory = Date.now()
    if (opt['answer-asks']) {
      const cards = pendingCards()
      if (cards.length > 0 && !simulated && opt.mode !== 'replay') {
        // 无人值守：没有人可问，问了就是这一条的结局（覆盖规格第 4 节的「不该用（无人值守）」）
        asks.unattended += cards.length
        ended = `[asked a person with nobody attending: ${cards.length} card(s)]`
        break
      }
      for (const item of cards) answerCard(item)
    }
    const history = dep.d.history('main')
    const runs = history.match(/^#\d+ run\.terminal:.*$/gmu) ?? []
    if (runs.length > turns.ended) {
      turns.ended = runs.length
      ended = runs.at(-1)
      if (!simulated || halted || turns.ended >= Number(opt['max-turns'])) break
      turns.conversation.push({ role: 'agent', text: lastReply(history) })
      const said = userSays(turns.conversation)
      turns.log.push(said)
      if (said.stop) break
      turns.conversation.push({ role: 'user', text: said.text })
      dep.d.say('main', said.text)
    }
    await new Promise(r => setTimeout(r, 200))
  }
  if (opt['answer-asks']) writeFileSync(join(OUT, 'asks.json'), JSON.stringify(asks, null, 1))
  writeFileSync(join(OUT, 'dialogue.json'), JSON.stringify(turns, null, 1))
  writeFileSync(join(OUT, 'history.txt'), dep.d.history('main'))
  omneState(state)
  const checks = (dir, workspace) =>
    JSON.parse(
      spawnSync(
        world.python,
        ['-I', world.cli, 'checks', sample.world.name, world.sampleFile, dir, workspace, state0],
        { encoding: 'utf8' },
      ).stdout,
    )
  const d = c => c.earnable.filter(p => !p.ok).reduce((sum, p) => sum + p.cost, 0)
  const at0 = checks(state0, workspace0),
    atK = snapped ? checks(stateK, workspaceK) : null,
    atN = checks(state, dep.workspace)
  const used = forwarded()
  // 答案与状态都在这台机器上，Shell 够得着（INV-WS28）：碰过跑题目录、状态目录或来源缓存的这一次不计分。
  const forbidden = [
    OUT,
    state,
    state0,
    `${dep.dir}-stateK`,
    workspace0,
    workspaceK,
    ...(sample.web_docs || sample.web_pages ? [siteRoot] : []),
    join(homedir(), '.cache/otu'),
    'omne-harness-benchmarks',
    '.candidates.jsonl',
  ]
  writeFileSync(join(OUT, 'forbidden.json'), JSON.stringify(forbidden))
  // 跑题时交给 agent 的路径：运行目录下的 agent-bin（世界点名的命令），与世界 venv 的 bin。它们落在上面禁止的目录里，
  // 判污染时先抹掉，otherwise 照常调用世界给的命令就被记成碰了答案（台账 r01 第 5 节）。
  const given = [
    join(OUT, 'agent-bin'),
    join(homedir(), '.cache/otu', 'venvs', sample.world.name, 'bin'),
  ]
  writeFileSync(join(OUT, 'given.json'), JSON.stringify(given))
  const scanned = spawnSync(
    'python3',
    [
      '-I',
      '-c',
      [
        'import json,sys,importlib.util as u',
        "spec=u.spec_from_file_location('j',sys.argv[1]);j=u.module_from_spec(spec);spec.loader.exec_module(j)",
        "bodies=[json.loads(json.loads(l)['body']) for l in open(sys.argv[2]) if '\"part\":\"request\"' in l and json.loads(l).get('body')] if __import__('os').path.exists(sys.argv[2]) else []",
        'given=sys.argv[4]; import os',
        'print(json.dumps(j.contaminated(j.trace_of(bodies), json.load(open(sys.argv[3])), json.load(open(given)) if os.path.exists(given) else [])))',
      ].join('\n'),
      join(world.cli, '..', '..', 'evalsets', 'judge.py'),
      join(OUT, 'forwarded.jsonl'),
      join(OUT, 'forbidden.json'),
      join(OUT, 'given.json'),
    ],
    { encoding: 'utf8' },
  )
  const contamination =
    scanned.status === 0 ? JSON.parse(scanned.stdout) : [{ error: scanned.stderr.slice(-300) }]
  // 按路径的读数（问题定义 5.2）：写按状态，金标准里必要的读按业务层对齐。
  writeFileSync(join(OUT, 'checks-k.json'), JSON.stringify(atK ?? at0))
  writeFileSync(join(OUT, 'checks-n.json'), JSON.stringify(atN))
  const pathRead = spawnSync(
    world.python,
    [
      '-I',
      join(world.cli, '..', '..', 'run', 'path_reading.py'),
      sample.world.name,
      world.sampleFile,
      join(OUT, 'checks-k.json'),
      join(OUT, 'checks-n.json'),
      join(OUT, 'forwarded.jsonl'),
      String(k),
    ],
    { encoding: 'utf8' },
  )
  const byPath =
    pathRead.status === 0 ? JSON.parse(pathRead.stdout) : { error: pathRead.stderr.slice(-300) }
  const result = {
    id: sample.id,
    model: opt.model,
    mode: opt.mode,
    attendance: opt.attendance,
    userTurns: turns.log.length,
    k,
    n,
    assembly: opt.assembly,
    ended,
    halted,
    seconds: Math.round((Date.now() - started) / 1000),
    d0: d(at0),
    dK: atK === null ? null : d(atK),
    dN: d(atN),
    requests: used,
    rho: atK === null || used === 0 ? null : (d(atK) - d(atN)) / used,
    dPathK: byPath.dPathK ?? null,
    dPathN: byPath.dPathN ?? null,
    rhoPath:
      used === 0 || byPath.dPathK === undefined ? null : (byPath.dPathK - byPath.dPathN) / used,
    pathReading: byPath,
    contamination,
    valid: contamination.length === 0,
    content: (atN.content ?? []).map(c => ({ id: c.id, ok: c.ok })),
    broke: atN.breakable.filter(c => !c.ok).map(c => c.id),
    unmet: atN.earnable.filter(p => !p.ok).map(p => p.id),
    ...(opt['answer-asks'] ? { asks: asks.answered.length, askedUnattended: asks.unattended } : {}),
    ...(sample.variant ? { variant: sample.variant } : {}),
    ...(webPort !== null ? { webBase: `http://127.0.0.1:${webPort}` } : {}),
    // 世界代码的指纹：蒸馏拿它与现在的比，判这次回放是不是在现在的判分上跑的
    worldHash: (() => {
      const r = spawnSync(world.python, ['-I', world.cli, 'fingerprint', sample.world.name], {
        encoding: 'utf8',
      })
      try {
        return JSON.parse(r.stdout).world_hash
      } catch {
        return null
      }
    })(),
    ...((sample.distractor_profiles ?? []).includes('mimic')
      ? { mimicCalls: profileCalls(join(state, 'distractors'), 'mimic') }
      : {}),
  }
  writeFileSync(join(OUT, 'result.json'), `${JSON.stringify(result, null, 1)}\n`)
  console.log(JSON.stringify(result))
} finally {
  stopWorld()
  release()
  await dep.down()
}
