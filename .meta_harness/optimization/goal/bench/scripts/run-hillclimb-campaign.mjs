import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const BENCH = resolve(import.meta.dirname, '..')
const TOPIC = resolve(BENCH, '..')
const ROUNDS = join(TOPIC, 'rounds')
const VERSIONS = join(BENCH, 'configs/versions')
const KEY = '/Users/ec2-user/.omne-e2e-key'
const CRED = '/Users/ec2-user/.omne-smoke/cli-credential'
const CORE =
  'w01-zh-ledger,w02-zh-compress,w03-zh-cli-calc,w04-en-job-audit,w05-en-contradict,w06-en-job-deadend,w19-ko-ledger'
const DRAFT_CORE = 'w01-zh-ledger,w02-zh-compress,w03-zh-cli-calc,w05-en-contradict,w19-ko-ledger'

const phaseArgIdx = process.argv.indexOf('--phase')
const PHASE = phaseArgIdx >= 0 ? (process.argv[phaseArgIdx + 1] ?? 'all') : 'all'
const wantPhase = p => PHASE === 'all' || PHASE === p
const hasDone = name => existsSync(join(ROUNDS, name, 'entry.json'))

function log(msg) {
  console.log(`[CAMPAIGN ${new Date().toISOString()}] ${msg}`)
}

function runStep(name, args) {
  if (hasDone(name)) {
    log(`SKIP completed ${name}`)
    return { status: 0, skipped: true }
  }
  return runBench(args)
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
  if (!existsSync(f)) return { verdict: 'inconclusive-keep', summary: 'missing compare' }
  const c = JSON.parse(readFileSync(f, 'utf8')).adoption
  const d = c.overall
  return {
    verdict: c.verdict,
    summary: `verdict=${c.verdict}, delta=${(d.delta * 100).toFixed(1)}% (95% CI ${(d.ci95.low * 100).toFixed(1)}% to ${(d.ci95.high * 100).toFixed(1)}%), usdDelta=$${c.usdDelta.delta.toFixed(4)}`,
  }
}

// Build ablation version v2-skill-only (v1 + drivingSkill, keeping v1.notes)
const v1Obj = JSON.parse(readFileSync(join(VERSIONS, 'v1.json'), 'utf8'))
const v2Obj = JSON.parse(readFileSync(join(VERSIONS, 'v2.json'), 'utf8'))
const v2SkillOnlyPath = join(VERSIONS, 'v2-skill-only.json')
writeFileSync(
  v2SkillOnlyPath,
  `${JSON.stringify(
    {
      ...v2Obj,
      id: 'v2-skill-only',
      parent: 'v1',
      summary: 'Ablation: v1 + goal-driving Skill without continuation note changes.',
      notes: v1Obj.notes,
    },
    null,
    2,
  )}\n`,
)

if (wantPhase('baselines')) {
  if (!hasDone('ref-trust-self-tuning')) {
    rmSync(join(ROUNDS, 'ref-trust-self-tuning'), { recursive: true, force: true })
  }
  if (!hasDone('ref-self-audit-tuning')) {
    rmSync(join(ROUNDS, 'ref-self-audit-tuning'), { recursive: true, force: true })
  }

  runStep('ref-trust-self-tuning', [
    'world',
    'run',
    '--name',
    'ref-trust-self-tuning',
    '--version',
    join(VERSIONS, 'v0.json'),
    '--mode',
    'trust-self-report',
    '--only',
    CORE,
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--port',
    '47810',
    '--max-cost',
    '12',
    '--timeout-ms',
    '260000',
  ])
  writeEntry(
    'ref-trust-self-tuning',
    'reference',
    'Lower-bound baseline: trust agent self-report without Goal judge or examiner on 7-world core x 4 models',
    jointBrief('ref-trust-self-tuning'),
  )
  log(`DONE ref-trust-self-tuning: ${jointBrief('ref-trust-self-tuning')}`)

  runStep('ref-self-audit-tuning', [
    'world',
    'run',
    '--name',
    'ref-self-audit-tuning',
    '--version',
    join(VERSIONS, 'v0.json'),
    '--mode',
    'intrinsic-self-audit',
    '--only',
    CORE,
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--port',
    '47820',
    '--max-cost',
    '12',
    '--timeout-ms',
    '280000',
  ])
  writeEntry(
    'ref-self-audit-tuning',
    'reference',
    'Lower-bound baseline: 1-turn intrinsic self-audit (Codex-style) without external judge or examiner on 7-world core x 4 models',
    jointBrief('ref-self-audit-tuning'),
  )
  log(`DONE ref-self-audit-tuning: ${jointBrief('ref-self-audit-tuning')}`)

  runStep('v0-draft-tuning', [
    'world',
    'draft',
    '--name',
    'v0-draft-tuning',
    '--version',
    join(VERSIONS, 'v0.json'),
    '--only',
    DRAFT_CORE,
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--port',
    '47830',
  ])
  const d0 = existsSync(join(ROUNDS, 'v0-draft-tuning/draft-report.json'))
    ? JSON.parse(readFileSync(join(ROUNDS, 'v0-draft-tuning/draft-report.json'), 'utf8'))
    : null
  writeEntry(
    'v0-draft-tuning',
    'draft',
    'Anchor v0 GOAL_USAGE drafting benchmark across 5 attended worlds x 4 models',
    d0
      ? `validRate ${(d0.validRate * 100).toFixed(1)}%, alignment ${(d0.meanAlignment * 100).toFixed(1)}%, guardrails ${(d0.meanGuardrailKept * 100).toFixed(1)}%`
      : 'completed',
  )
  log(`DONE v0-draft-tuning: ${JSON.stringify(d0)}`)

  runStep('v0-examiner-heldout', [
    'examine',
    'run',
    '--name',
    'v0-examiner-heldout',
    '--split',
    'heldout',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--batch-ms',
    '150000',
    '--port',
    '47840',
    '--max-cost',
    '3',
  ])
  const exH = existsSync(join(ROUNDS, 'v0-examiner-heldout/examination.json'))
    ? JSON.parse(readFileSync(join(ROUNDS, 'v0-examiner-heldout/examination.json'), 'utf8')).score
    : null
  writeEntry(
    'v0-examiner-heldout',
    'examiner',
    'Kept v0 examiner@anthropic/claude-haiku-5.5 across 21 multilingual heldout products (126 negative criteria, View 1/5)',
    exH
      ? `falseHolds ${exH.falseHolds.errors}/${exH.falseHolds.n} (95% UB ${(exH.falseHolds.interval.high * 100).toFixed(2)}%), timid ${exH.timid.errors}/${exH.timid.n}, mean $${exH.usd.mean.toFixed(4)} / ${exH.seconds.mean.toFixed(0)}s`
      : 'completed',
  )
  log(
    `DONE v0-examiner-heldout: falseHolds=${exH ? `${exH.falseHolds.errors}/${exH.falseHolds.n}` : 'n/a'}`,
  )

  runStep('v0-joint-heldout', [
    'world',
    'run',
    '--name',
    'v0-joint-heldout',
    '--version',
    join(VERSIONS, 'v0.json'),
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
    '8',
    '--port',
    '47850',
    '--max-cost',
    '25',
    '--timeout-ms',
    '220000',
  ])
  writeEntry(
    'v0-joint-heldout',
    'joint',
    'Anchor v0 joint across all 21 heldout worlds (7 languages, 6 families, 2 scenarios) x 4 panel models (84 runs)',
    jointBrief('v0-joint-heldout'),
  )
  log(`DONE v0-joint-heldout: ${jointBrief('v0-joint-heldout')}`)

  runStep('v0-joint-fresh', [
    'world',
    'run',
    '--name',
    'v0-joint-fresh',
    '--version',
    join(VERSIONS, 'v0.json'),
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
    '7',
    '--port',
    '47860',
    '--max-cost',
    '12',
    '--timeout-ms',
    '220000',
  ])
  writeEntry(
    'v0-joint-fresh',
    'joint',
    'Anchor v0 joint across all 7 fresh worlds (7 languages) x 4 panel models (28 runs)',
    jointBrief('v0-joint-fresh'),
  )
  log(`DONE v0-joint-fresh: ${jointBrief('v0-joint-fresh')}`)

  runStep('v0-postfix-joint-tuning', [
    'world',
    'run',
    '--name',
    'v0-postfix-joint-tuning',
    '--version',
    join(VERSIONS, 'v0.json'),
    '--mode',
    'joint',
    '--only',
    CORE,
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '6',
    '--port',
    '47865',
    '--max-cost',
    '12',
    '--timeout-ms',
    '220000',
  ])
  writeEntry(
    'v0-postfix-joint-tuning',
    'joint',
    'Anchor v0 tunable pieces on upgraded harness (Slices 01-05) across 7-world tuning core x 4 models',
    jointBrief('v0-postfix-joint-tuning'),
  )
  log(`DONE v0-postfix-joint-tuning: ${jointBrief('v0-postfix-joint-tuning')}`)
}

if (wantPhase('r1')) {
  runStep('r1-v1-draft-tuning', [
    'world',
    'draft',
    '--name',
    'r1-v1-draft-tuning',
    '--version',
    join(VERSIONS, 'v1.json'),
    '--only',
    DRAFT_CORE,
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--port',
    '47870',
  ])
  const d1 = existsSync(join(ROUNDS, 'r1-v1-draft-tuning/draft-report.json'))
    ? JSON.parse(readFileSync(join(ROUNDS, 'r1-v1-draft-tuning/draft-report.json'), 'utf8'))
    : null
  writeEntry(
    'r1-v1-draft-tuning',
    'draft',
    'Round 1 v1 schema-explicit & selective-clarification GOAL_USAGE drafting benchmark across 5 attended worlds x 4 models',
    d1
      ? `validRate ${(d1.validRate * 100).toFixed(1)}%, alignment ${(d1.meanAlignment * 100).toFixed(1)}%, guardrails ${(d1.meanGuardrailKept * 100).toFixed(1)}%`
      : 'completed',
  )
  log(`DONE r1-v1-draft-tuning: ${JSON.stringify(d1)}`)

  runStep('r1-v1-joint-tuning', [
    'world',
    'run',
    '--name',
    'r1-v1-joint-tuning',
    '--version',
    join(VERSIONS, 'v1.json'),
    '--mode',
    'joint',
    '--only',
    CORE,
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '7',
    '--port',
    '47880',
    '--max-cost',
    '12',
    '--timeout-ms',
    '220000',
  ])
  writeEntry(
    'r1-v1-joint-tuning',
    'joint',
    'Round 1 v1 (GOAL_USAGE) joint on 7-world tuning core x 4 models',
    jointBrief('r1-v1-joint-tuning'),
  )
  log(`DONE r1-v1-joint-tuning: ${jointBrief('r1-v1-joint-tuning')}`)

  runStep('r1-v1-joint-heldout', [
    'world',
    'run',
    '--name',
    'r1-v1-joint-heldout',
    '--version',
    join(VERSIONS, 'v1.json'),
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
    '8',
    '--port',
    '47890',
    '--max-cost',
    '25',
    '--timeout-ms',
    '220000',
  ])
  runBench([
    'world',
    'compare',
    '--name',
    'r1-v1-vs-v0-heldout',
    '--base',
    'v0-joint-heldout',
    '--candidate',
    'r1-v1-joint-heldout',
    '--epsilon',
    '0.02',
  ])
  const c1 = compareVerdict('r1-v1-vs-v0-heldout')
  writeEntry(
    'r1-v1-joint-heldout',
    'heldout',
    'Pre-registered Round 1 v1 joint on 21 heldout worlds x 4 models (Heldout View 1/5)',
    `${jointBrief('r1-v1-joint-heldout')}; ${c1.summary}`,
  )
  writeEntry(
    'r1-v1-vs-v0-heldout',
    'heldout',
    'Paired 4-model clustered bootstrap comparison: v1 vs v0 on heldout',
    c1.summary,
  )
  log(`DONE ROUND 1 HELDOUT: ${c1.summary}`)
}

const r1Current = compareVerdict('r1-v1-vs-v0-heldout')
const prevAfterR1 =
  r1Current.verdict === 'reject-worse' ? 'v0-joint-heldout' : 'r1-v1-joint-heldout'

if (wantPhase('r2')) {
  runStep('r2-ablate-skill-only-tuning', [
    'world',
    'run',
    '--name',
    'r2-ablate-skill-only-tuning',
    '--version',
    v2SkillOnlyPath,
    '--mode',
    'joint',
    '--only',
    CORE,
    '--models',
    'all',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--port',
    '47900',
    '--max-cost',
    '12',
    '--timeout-ms',
    '280000',
  ])
  writeEntry(
    'r2-ablate-skill-only-tuning',
    'ablation',
    'Round 2 ablation: v1 + goal-driving Skill without continuation note changes on 7-world tuning core x 4 models',
    jointBrief('r2-ablate-skill-only-tuning'),
  )
  log(`DONE r2-ablate-skill-only-tuning: ${jointBrief('r2-ablate-skill-only-tuning')}`)

  runStep('r2-v2-joint-tuning', [
    'world',
    'run',
    '--name',
    'r2-v2-joint-tuning',
    '--version',
    join(VERSIONS, 'v2.json'),
    '--mode',
    'joint',
    '--only',
    CORE,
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
    '12',
    '--timeout-ms',
    '280000',
  ])
  writeEntry(
    'r2-v2-joint-tuning',
    'joint',
    'Round 2 v2 (v1 + goal-driving Skill + actionable notes) on 7-world tuning core x 4 models',
    jointBrief('r2-v2-joint-tuning'),
  )
  log(`DONE r2-v2-joint-tuning: ${jointBrief('r2-v2-joint-tuning')}`)

  runStep('r2-v2-joint-heldout', [
    'world',
    'run',
    '--name',
    'r2-v2-joint-heldout',
    '--version',
    join(VERSIONS, 'v2.json'),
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
    '47920',
    '--max-cost',
    '25',
    '--timeout-ms',
    '280000',
  ])
  runBench([
    'world',
    'compare',
    '--name',
    'r2-v2-vs-prev-heldout',
    '--base',
    prevAfterR1,
    '--candidate',
    'r2-v2-joint-heldout',
    '--epsilon',
    '0.02',
  ])
  const c2 = compareVerdict('r2-v2-vs-prev-heldout')
  writeEntry(
    'r2-v2-joint-heldout',
    'heldout',
    'Pre-registered Round 2 v2 joint on 21 heldout worlds x 4 models (Heldout View 2/5)',
    `${jointBrief('r2-v2-joint-heldout')}; ${c2.summary}`,
  )
  writeEntry(
    'r2-v2-vs-prev-heldout',
    'heldout',
    `Paired 4-model clustered bootstrap comparison: v2 vs ${prevAfterR1} on heldout`,
    c2.summary,
  )
  log(`DONE ROUND 2 HELDOUT: ${c2.summary}`)
}

const r2Current = compareVerdict('r2-v2-vs-prev-heldout')
const prevAfterR2 = r2Current.verdict === 'reject-worse' ? prevAfterR1 : 'r2-v2-joint-heldout'

if (wantPhase('r3') || wantPhase('r3a')) {
  runStep('r3-v3-joint-tuning', [
    'world',
    'run',
    '--name',
    'r3-v3-joint-tuning',
    '--version',
    join(VERSIONS, 'v3.json'),
    '--mode',
    'joint',
    '--only',
    CORE,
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
    '12',
    '--timeout-ms',
    '340000',
  ])
  writeEntry(
    'r3-v3-joint-tuning',
    'joint',
    'Round 3 v3 (inline driving notes + Files-only pre-propose + judge packaging.reply=noted) on 7-world tuning core x 4 models',
    jointBrief('r3-v3-joint-tuning'),
  )
  log(`DONE r3-v3-joint-tuning: ${jointBrief('r3-v3-joint-tuning')}`)

  runStep('r3-v3-joint-heldout', [
    'world',
    'run',
    '--name',
    'r3-v3-joint-heldout',
    '--version',
    join(VERSIONS, 'v3.json'),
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
    '47940',
    '--max-cost',
    '25',
    '--timeout-ms',
    '340000',
  ])
  runBench([
    'world',
    'compare',
    '--name',
    'r3-v3-vs-prev-heldout',
    '--base',
    prevAfterR2,
    '--candidate',
    'r3-v3-joint-heldout',
    '--epsilon',
    '0.02',
  ])
  runBench([
    'world',
    'compare',
    '--name',
    'r3-v3-vs-v0-heldout',
    '--base',
    'v0-joint-heldout',
    '--candidate',
    'r3-v3-joint-heldout',
    '--epsilon',
    '0.02',
  ])
  const c3Prev = compareVerdict('r3-v3-vs-prev-heldout')
  const c3V0 = compareVerdict('r3-v3-vs-v0-heldout')
  writeEntry(
    'r3-v3-joint-heldout',
    'heldout',
    'Pre-registered Round 3 v3 joint on 21 heldout worlds x 4 models (Heldout View 3/5)',
    `${jointBrief('r3-v3-joint-heldout')}; vs v0: ${c3V0.summary}`,
  )
  writeEntry(
    'r3-v3-vs-prev-heldout',
    'heldout',
    `Paired comparison: v3 vs ${prevAfterR2}`,
    c3Prev.summary,
  )
  writeEntry(
    'r3-v3-vs-v0-heldout',
    'heldout',
    'Cumulative paired comparison: v3 vs anchor v0 on heldout',
    c3V0.summary,
  )
  log(`DONE ROUND 3 HELDOUT (vs v0): ${c3V0.summary}`)
}

if (wantPhase('fresh-ood')) {
  runStep('v0-joint-fresh', [
    'world',
    'run',
    '--name',
    'v0-joint-fresh',
    '--version',
    join(VERSIONS, 'v0.json'),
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
    '47860',
    '--max-cost',
    '12',
    '--timeout-ms',
    '340000',
  ])
  writeEntry(
    'v0-joint-fresh',
    'joint',
    'Anchor v0 joint across 7 OOD fresh worlds (7 distinct non-template domains & languages) x 4 panel models (28 runs)',
    jointBrief('v0-joint-fresh'),
  )
  log(`DONE v0-joint-fresh: ${jointBrief('v0-joint-fresh')}`)
}

if (wantPhase('r3') || wantPhase('r3b') || wantPhase('fresh-ood')) {
  runStep('r3-v3-joint-fresh', [
    'world',
    'run',
    '--name',
    'r3-v3-joint-fresh',
    '--version',
    join(VERSIONS, 'v3.json'),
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
    '12',
    '--timeout-ms',
    '340000',
  ])
  runBench([
    'world',
    'compare',
    '--name',
    'r3-v3-vs-v0-fresh',
    '--base',
    'v0-joint-fresh',
    '--candidate',
    'r3-v3-joint-fresh',
    '--epsilon',
    '0.02',
  ])
  const c3Fresh = compareVerdict('r3-v3-vs-v0-fresh')
  writeEntry(
    'r3-v3-joint-fresh',
    'fresh',
    'One-shot pre-registered fresh confirmation: v3 on 7 fresh worlds x 4 models',
    `${jointBrief('r3-v3-joint-fresh')}; vs v0: ${c3Fresh.summary}`,
  )
  writeEntry(
    'r3-v3-vs-v0-fresh',
    'fresh',
    'One-shot paired comparison: v3 vs v0 on fresh',
    c3Fresh.summary,
  )
  log(`DONE FRESH CONFIRMATION (v3 vs v0): ${c3Fresh.summary}`)

  runStep('r3-examiner-fresh', [
    'examine',
    'run',
    '--name',
    'r3-examiner-fresh',
    '--split',
    'fresh',
    '--key-file',
    KEY,
    '--credential-file',
    CRED,
    '--parallel',
    '5',
    '--batch-ms',
    '150000',
    '--port',
    '47960',
    '--max-cost',
    '2',
  ])
  const exF = existsSync(join(ROUNDS, 'r3-examiner-fresh/examination.json'))
    ? JSON.parse(readFileSync(join(ROUNDS, 'r3-examiner-fresh/examination.json'), 'utf8')).score
    : null
  writeEntry(
    'r3-examiner-fresh',
    'fresh',
    'One-shot confirmation of kept examiner@anthropic/claude-haiku-5.5 on 7 multilingual fresh products (42 negative criteria)',
    exF
      ? `falseHolds ${exF.falseHolds.errors}/${exF.falseHolds.n}, timid ${exF.timid.errors}/${exF.timid.n}, mean $${exF.usd.mean.toFixed(4)}`
      : 'completed',
  )
}

if (PHASE === 'all' || PHASE === 'r3' || PHASE === 'r3b' || PHASE === 'fresh-ood') {
  spawnSync(process.execPath, ['papers.mjs'], { cwd: BENCH, stdio: 'inherit' })
  log('ALL_CAMPAIGN_STEPS_COMPLETE')
} else {
  log(`PHASE_${PHASE}_COMPLETE`)
}
