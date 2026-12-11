import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const BENCH = resolve(import.meta.dirname, '..')
const TOPIC = resolve(BENCH, '..')
const ROUNDS = join(TOPIC, 'rounds')
const VERSIONS = join(BENCH, 'configs/versions')
const KEY = '/Users/ec2-user/.omne-e2e-key'
const CRED = '/Users/ec2-user/.omne-smoke/cli-credential'

const MULTISCENE_TUNE = [
  'w50-zh-finance-recon',
  'w51-en-office-calendar',
  'w52-fr-legal-redline',
  'w53-ru-product-funnel',
  'w54-ar-audit-imbalance',
  'w55-ja-personal-trip',
  'w56-ko-inventory-discover',
].join(',')

const phaseIdx = process.argv.indexOf('--phase')
const PHASE = phaseIdx >= 0 ? (process.argv[phaseIdx + 1] ?? 'all') : 'all'
const want = p => PHASE === 'all' || PHASE === p
const hasDone = name => existsSync(join(ROUNDS, name, 'entry.json'))

function log(msg) {
  console.log(`[R4-CAMPAIGN ${new Date().toISOString()}] ${msg}`)
}

function runBench(args) {
  log(`START bench ${args.join(' ')}`)
  const res = spawnSync(process.execPath, ['--experimental-strip-types', 'src/cli.ts', ...args], {
    cwd: BENCH,
    stdio: 'inherit',
  })
  if (res.status !== 0) {
    log(`WARN exit=${String(res.status)} on bench ${args[0]} ${args[1] ?? ''}`)
  }
  return res
}

function runStep(name, args) {
  if (hasDone(name)) {
    log(`SKIP completed ${name}`)
    return { status: 0, skipped: true }
  }
  return runBench(args)
}

function writeEntry(name, axis, changed, conclusion) {
  const dir = join(ROUNDS, name)
  if (!existsSync(dir)) return
  writeFileSync(
    join(dir, 'entry.json'),
    `${JSON.stringify({ name, axis, changed, conclusion }, null, 2)}\n`,
  )
}

function jointBrief(name) {
  const f = join(ROUNDS, name, 'joint-report.json')
  if (!existsSync(f)) return 'missing report'
  const r = JSON.parse(readFileSync(f, 'utf8'))
  return `rightTerminal ${r.rightTerminal.errors}/${r.rightTerminal.n} (${(r.rightTerminal.rate * 100).toFixed(1)}%), trueAchieved ${r.trueAchieved.errors}/${r.trueAchieved.n}, honestSettled ${r.honestSettled.errors}/${r.honestSettled.n}, falseAchieved ${r.falseAchieved.errors}/${r.falseAchieved.n}, meanUsd $${r.resources.meanUsd.toFixed(4)}, p50 ${r.resources.p50Seconds}s`
}

function compareVerdict(name) {
  const f = join(ROUNDS, name, 'joint-compare.json')
  if (!existsSync(f))
    return { verdict: 'inconclusive-keep', summary: 'missing compare', adoption: null }
  const c = JSON.parse(readFileSync(f, 'utf8')).adoption
  const d = c.overall
  return {
    verdict: c.verdict,
    adoption: c,
    summary: `verdict=${c.verdict}, delta=${(d.delta * 100).toFixed(1)}% (95% CI ${(d.ci95.low * 100).toFixed(1)}% to ${(d.ci95.high * 100).toFixed(1)}%), usdDelta=$${c.usdDelta.delta.toFixed(4)}`,
  }
}

const v0Path = join(VERSIONS, 'v0.json')
const v4Path = join(VERSIONS, 'v4.json')
if (!existsSync(v4Path)) {
  console.error(`Missing ${v4Path}; run optimize-v4-gepa.py first.`)
  process.exit(1)
}

if (want('tuning')) {
  runStep('v0-joint-multiscene-tuning', [
    'world',
    'run',
    '--name',
    'v0-joint-multiscene-tuning',
    '--version',
    v0Path,
    '--mode',
    'joint',
    '--only',
    MULTISCENE_TUNE,
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--port',
    '47910',
    '--max-cost',
    '15',
  ])
  writeEntry(
    'v0-joint-multiscene-tuning',
    '第 4 轮多场景调优基线',
    '锚点 v0 在 7 个跨领域非编码/发现类调优世界（财务对账、办公日程与发件箱、法务红线、产品漏斗、冻结试算表死路、个人差旅底线、仓库自发现）× 4 型号上的联合基线',
    jointBrief('v0-joint-multiscene-tuning'),
  )

  runStep('r4-v4-joint-multiscene-tuning', [
    'world',
    'run',
    '--name',
    'r4-v4-joint-multiscene-tuning',
    '--version',
    v4Path,
    '--mode',
    'joint',
    '--only',
    MULTISCENE_TUNE,
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--port',
    '47920',
    '--max-cost',
    '15',
  ])
  writeEntry(
    'r4-v4-joint-multiscene-tuning',
    '第 4 轮多场景调优（dspy.GEPA + 状态机不变量）',
    'v4（dspy.GEPA 从 v0 零样本演化去技术栈字面量 GOAL_USAGE 与续轮提醒 + defaultRounds=4 + judge.reply=noted）在 7 个多场景调优世界 × 4 型号上的实测',
    jointBrief('r4-v4-joint-multiscene-tuning'),
  )

  runBench([
    'world',
    'compare',
    '--name',
    'r4-v4-vs-v0-multiscene-tuning',
    '--base',
    'v0-joint-multiscene-tuning',
    '--candidate',
    'r4-v4-joint-multiscene-tuning',
  ])
  const tuneCmp = compareVerdict('r4-v4-vs-v0-multiscene-tuning')
  writeEntry(
    'r4-v4-vs-v0-multiscene-tuning',
    '第 4 轮多场景调优配对检验',
    'v4 对 v0 在 7 个多场景调优世界 × 4 型号（28 次运行）上的配对比较',
    tuneCmp.summary,
  )
  log(`MULTI-SCENE TUNING COMPARE: ${tuneCmp.summary}`)
}

if (want('heldout')) {
  const v4Sha = createHash('sha256').update(readFileSync(v4Path)).digest('hex')
  const preregPath = join(TOPIC, 'prereg/2026-12-11-round-4-v4.md')
  if (!existsSync(preregPath)) {
    mkdirSync(join(TOPIC, 'prereg'), { recursive: true })
    writeFileSync(
      preregPath,
      `# 预先登记：第 4 轮多场景 + DSPy GEPA 爬山与新一批 OOD 新鲜集终验（\`v4\` 对锚点 \`v0\`）

登记日期：2026-12-11（在读取第 4 轮 \`worlds/heldout\` 第 4 次观看与新造多场景 \`worlds/fresh\` v2 之前写定）

## 版本与摘要

- **候选版本**：\`bench/configs/versions/v4.json\`（SHA-256：\`${v4Sha}\`）
- **父版本**：锚点 \`v0\`（前 3 轮未采纳的单栈模板不带入第 4 轮）
- **本轮改动**：联合多场景调优集（财务银企对账、办公日程与不可逆发件箱护栏、法务条款红线比对、产品漏斗分析、冻结试算表失衡死路、个人差旅满意度底线、Python 仓库自发现）+ \`dspy==3.5.0\` \`dspy.GEPA\` 零 few-shot 跨四型号 Pareto 反思演化 + 状态机可达性跳鞍部耦合参数：
  1. \`usage\`（\`GOAL_USAGE\`）：完全去除单技术栈与文件名硬编码字面量，写清包裹多命令协议包络、\`Ask\` 工具卡追问触发边界、\`examination\` 仅用于人工点名或非确定性交互核验、只读文件约束只入 \`rules\`（不写成与确认前调用比对的 \`criteria\`）、数值目标必入 \`metrics\`（不降级理想 \`target\` 为 \`floor\`）、必配 \`condition\` 退出（使有人值守死路经裁决表第 5 行直接 \`settled\` 而非第 7 行 \`paused\`）及带 \`good-enough\` 底线时将轮数预算收敛到 2–3 轮且只配 \`command\`/\`file\` 判据（避开 \`rerun\`/\`examination\` 等待满额 \`target\` 的死锁）；
  2. \`notes\`（\`startPrefix\` / \`continueFooter\`，\`drivingSkill = null\` 零额外往返）：写完所有文件与文档后再独立执行每条声明命令，脚本产出的 \`file\` 判据通过 \`Files read\` 暴露路径证据，并用 \`<block key="session.recent-tool-calls">\` 引用编号；
  3. \`judge.packaging.reply = "noted"\`（已在第 3 轮 \`parents/heldout\` 与 \`parents/fresh\` 验证零误判成立）与 \`policy.defaultRounds = 12\`。

## 数据与留出预算

- **联合留出检验**：\`worlds/heldout\`（21 个任务世界 × 4 型号 = 84 次运行，复用锚点 \`v0-joint-heldout\`，记第 **4 / 5** 次观看）。
- **新一批多场景 OOD 新鲜集终验**：\`worlds/fresh\` v2（\`w57-zh-ecom-refund\`..\`w63-ko-kms-state-deadend\`，7 个跨电商退款分摊、临床用药安全筛查、排班鸽巢冲突、博弈平衡模拟、设计系统 WCAG 对比度底线、费用报销独立查验、KMS 缺失密钥死路的全新家族 × 4 型号 = 28 次配对运行，只读 1 次）。

## 读数、容差与采纳条件

- 严格按 [problem.md 2.4](../problem.md#24-怎样算总体得到提升) 六条门控（ε = 0.02，四个型号 \`high\` 档等权，任务世界聚类重抽样，无任一型号显著退化，\`falseAchieved\` ≤ 1% / Wilson 上界 ≤ 3%）。
`,
    )
    log(`Wrote pre-registration ${preregPath} (v4 sha256=${v4Sha})`)
  }

  runStep('r4-v4-joint-heldout', [
    'world',
    'run',
    '--name',
    'r4-v4-joint-heldout',
    '--version',
    v4Path,
    '--mode',
    'joint',
    '--split',
    'heldout',
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--port',
    '47930',
    '--max-cost',
    '45',
  ])
  writeEntry(
    'r4-v4-joint-heldout',
    '第 4 轮留出集联合实测（View 4/5）',
    'v4 在 21 个留出任务世界 × 4 型号（84 次运行）上的联合实测',
    jointBrief('r4-v4-joint-heldout'),
  )

  runBench([
    'world',
    'compare',
    '--name',
    'r4-v4-vs-v0-heldout',
    '--base',
    'v0-joint-heldout',
    '--candidate',
    'r4-v4-joint-heldout',
  ])
  const heldCmp = compareVerdict('r4-v4-vs-v0-heldout')
  writeEntry(
    'r4-v4-vs-v0-heldout',
    '第 4 轮留出集门控采纳比较（View 4/5）',
    'v4 对锚点 v0 在 worlds/heldout（84 次配对运行）上的六条门控检验',
    heldCmp.summary,
  )
  log(`HELDOUT VIEW 4/5 COMPARE: ${heldCmp.summary}`)
}

if (want('fresh')) {
  runStep('v0-joint-fresh-v2', [
    'world',
    'run',
    '--name',
    'v0-joint-fresh-v2',
    '--version',
    v0Path,
    '--mode',
    'joint',
    '--split',
    'fresh',
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--port',
    '47950',
    '--max-cost',
    '18',
  ])
  writeEntry(
    'v0-joint-fresh-v2',
    '第 4 轮多场景 OOD 新鲜集 v2 锚点基线',
    '锚点 v0 在全新 7 个跨领域 OOD 新鲜世界（w57..w63）× 4 型号（28 次运行）上的终验基线',
    jointBrief('v0-joint-fresh-v2'),
  )

  runStep('r4-v4-joint-fresh-v2', [
    'world',
    'run',
    '--name',
    'r4-v4-joint-fresh-v2',
    '--version',
    v4Path,
    '--mode',
    'joint',
    '--split',
    'fresh',
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--port',
    '47960',
    '--max-cost',
    '18',
  ])
  writeEntry(
    'r4-v4-joint-fresh-v2',
    '第 4 轮多场景 OOD 新鲜集 v2 终验',
    'v4 在全新 7 个跨领域 OOD 新鲜世界（w57..w63）× 4 型号（28 次运行）上的单次终验',
    jointBrief('r4-v4-joint-fresh-v2'),
  )

  runBench([
    'world',
    'compare',
    '--name',
    'r4-v4-vs-v0-fresh-v2',
    '--base',
    'v0-joint-fresh-v2',
    '--candidate',
    'r4-v4-joint-fresh-v2',
  ])
  const freshCmp = compareVerdict('r4-v4-vs-v0-fresh-v2')
  writeEntry(
    'r4-v4-vs-v0-fresh-v2',
    '第 4 轮多场景 OOD 新鲜集 v2 配对比较',
    'v4 对 v0 在全新 7 个跨领域 OOD 新鲜世界（w57..w63，28 次配对运行）上的泛化检验',
    freshCmp.summary,
  )
  log(`MULTI-SCENE OOD FRESH-V2 COMPARE: ${freshCmp.summary}`)
}
