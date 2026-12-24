// Stage 0 Deterministic Replay & Real-Host Latency Profiler for OMNE browser-use.
// Zero LLM calls. Imports real compiled OMNE modules from target worktree (--tree):
//   1. Real browser outline / diff / sign-in detection accuracy & truncation recall across Web Zoo + 7 languages
//   2. Real Omne Agent Browser.app host waterfall timings:
//      cold-start, open (clean / heavy nav / large DOM / slow script), act (1-step / 5-step / 10-step),
//      find, read (text / structure), shot, and signInFacts across 7 languages.
//   3. Zero-literal gate on Browser tool declaration & guide.
//
// Usage:
//   node .meta_harness/optimization/browser-use/bench/stage0/run_stage0.mjs \
//     --out /data/browser-use-m1/stage0/anchor.json [--repeat 3] [--tree .]

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { startWebZoo } from '../sandbox/web-zoo.mjs'

function parseArgs(argv) {
  const out = { tree: '.', out: '/data/browser-use-m1/stage0/anchor.json', repeat: 3 }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--tree') out.tree = argv[++i]
    else if (a === '--out') out.out = argv[++i]
    else if (a === '--repeat') out.repeat = Math.max(1, Number(argv[++i]))
  }
  return out
}

function stats(values) {
  const s = [...values].sort((a, b) => a - b)
  if (s.length === 0) return { n: 0, p50: 0, p95: 0, mean: 0, min: 0, max: 0 }
  const pick = q => s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))]
  const mean = s.reduce((a, b) => a + b, 0) / s.length
  return {
    n: s.length,
    p50: Number(pick(0.5).toFixed(2)),
    p95: Number(pick(0.95).toFixed(2)),
    mean: Number(mean.toFixed(2)),
    min: Number(s[0].toFixed(2)),
    max: Number(s[s.length - 1].toFixed(2)),
  }
}

async function timed(fn) {
  const t0 = performance.now()
  const value = await fn()
  return { ms: performance.now() - t0, value }
}

const args = parseArgs(process.argv.slice(2))
const TREE = resolve(args.tree)
const commit = execFileSync('git', ['-C', TREE, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

const hostBinary = join(
  TREE,
  'apps/agent-browser/out',
  process.arch === 'arm64' ? 'mac-arm64' : 'mac',
  'Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser',
)
if (!existsSync(hostBinary)) {
  throw new Error(
    `Packaged agent-browser binary not found at ${hostBinary}. Build & package apps/agent-browser first.`,
  )
}

const browserMod = await import(
  pathToFileURL(join(TREE, 'packages/execution/browser/dist/index.js')).href
)
const hostLocalMod = await import(
  pathToFileURL(join(TREE, 'packages/execution/browser-host-local/dist/index.js')).href
)
const toolDefsMod = await import(
  pathToFileURL(join(TREE, 'packages/execution/browser-tools/dist/index.js')).href
)

const { createBrowserInstance, DEFAULT_BROWSER_POLICY } = browserMod
const { NO_TENANT_IDENTITY } = await import(
  pathToFileURL(join(TREE, 'packages/execution/browser/dist/testing.js')).href
)
const { browserBackendFor, serverRun } = hostLocalMod

const stateDir = `/data/browser-use-m1/stage0/host-state-${Date.now()}`
mkdirSync(stateDir, { recursive: true })

const zoo = await startWebZoo()
const logs = []
const runId = await serverRun(process.platform, process.pid)
const backend = await browserBackendFor(process.platform, {
  host: () => ({ executable: hostBinary, stateDirectory: stateDir }),
  run: runId,
  clock: () => new Date().toISOString(),
  log: line => logs.push(line),
})
if (!backend) throw new Error('browserBackendFor returned undefined on this platform')

const instance = createBrowserInstance({
  backend,
  lease: { acquire: async () => 'held', release: async () => {} },
  policy: DEFAULT_BROWSER_POLICY,
  clock: () => new Date().toISOString(),
  incarnation: 'stage0',
  secrets: async () => ({ kind: 'refused', reason: 'no-secret' }),
  tenantIdentity: NO_TENANT_IDENTITY,
})

const scope = 'stage0-scope'
const timings = {
  coldStartPlusFirstOpen: [],
  openCleanForm: [],
  openHeavyNav14Form: [],
  openStressDom2000: [],
  openStressDom6000: [],
  openSlowScript1500ms: [],
  findElement: [],
  readText: [],
  readStructure: [],
  act1StepClick: [],
  act5StepBatchForm: [],
  act10StepBatchForm: [],
  shotViewport: [],
}

const outlineRecall = []
const signInMatrix = []
let zeroLiteralViolations = []

try {
  // 0. Check Browser tool declaration & guide literal hygiene
  const forbidden = [
    'web-zoo',
    '127.0.0.1',
    'Vendor Onboarding',
    'SKU-1001',
    'Operations Ticket Queue',
  ]
  const authorRes = toolDefsMod.browserToolModule.createAuthor({
    kind: 'object',
    entries: [
      { key: 'resultMaxBytes', value: { kind: 'number', lexeme: '65536' } },
      { key: 'captureMaxLongSide', value: { kind: 'number', lexeme: '2048' } },
      { key: 'imageMaxWidth', value: { kind: 'number', lexeme: '4096' } },
      { key: 'imageMaxHeight', value: { kind: 'number', lexeme: '4096' } },
      { key: 'imageMaxDecodedBytes', value: { kind: 'number', lexeme: '67108864' } },
      { key: 'imageConcurrency', value: { kind: 'number', lexeme: '4' } },
    ],
  })
  const guideText = JSON.stringify(authorRes)
  for (const word of forbidden) {
    if (guideText.includes(word)) zeroLiteralViolations.push(word)
  }

  // 1. Cold start + first open
  const cold = await timed(() =>
    instance.open(scope, { tab: null, destination: { url: `${zoo.origin}/docs/pricing` } }),
  )
  if (cold.value.kind !== 'done') throw new Error(`Cold open failed: ${JSON.stringify(cold.value)}`)
  timings.coldStartPlusFirstOpen.push(cold.ms)
  const tab = cold.value.value.tab

  // 2. Repeated latency & outline-recall benchmarks
  for (let r = 0; r < args.repeat; r += 1) {
    // 2a. Clean form (nav=0) vs Heavy nav form (nav=14)
    const f0 = await timed(() =>
      instance.open(scope, { tab, destination: { url: `${zoo.origin}/form/onboarding?nav=0` } }),
    )
    timings.openCleanForm.push(f0.ms)
    if (r === 0 && f0.value.kind === 'done') {
      const names = f0.value.value.outline.map(i => i.name)
      const targets = [
        'Company Name',
        'Contact Name',
        'Work Email',
        'Tax ID',
        'Country',
        'Contract Tier',
        'Billing City',
        'Postal Code',
        'Accept NDA',
        'Submit Onboarding',
      ]
      const hit = targets.filter(t => names.some(n => n.includes(t)))
      outlineRecall.push({
        page: '/form/onboarding?nav=0',
        outlineItems: f0.value.value.outline.length,
        truncatedMore: f0.value.value.more,
        targetCount: targets.length,
        targetsInOutline: hit.length,
        recall: Number((hit.length / targets.length).toFixed(4)),
        missing: targets.filter(t => !hit.includes(t)),
      })
    }

    const f14 = await timed(() =>
      instance.open(scope, { tab, destination: { url: `${zoo.origin}/form/onboarding?nav=14` } }),
    )
    timings.openHeavyNav14Form.push(f14.ms)
    if (r === 0 && f14.value.kind === 'done') {
      const names = f14.value.value.outline.map(i => i.name)
      const targets = [
        'Company Name',
        'Contact Name',
        'Work Email',
        'Tax ID',
        'Country',
        'Contract Tier',
        'Billing City',
        'Postal Code',
        'Accept NDA',
        'Submit Onboarding',
      ]
      const hit = targets.filter(t => names.some(n => n.includes(t)))
      outlineRecall.push({
        page: '/form/onboarding?nav=14',
        outlineItems: f14.value.value.outline.length,
        truncatedMore: f14.value.value.more,
        targetCount: targets.length,
        targetsInOutline: hit.length,
        recall: Number((hit.length / targets.length).toFixed(4)),
        missing: targets.filter(t => !hit.includes(t)),
      })
    }

    // 2b. Batch 5-step act vs 10-step act on /form/onboarding
    const act5 = await timed(() =>
      instance.act(scope, {
        tab,
        steps: [
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Company Name' },
            value: { kind: 'text', text: 'Acme Corp' },
          },
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Contact Name' },
            value: { kind: 'text', text: 'Lin Wei' },
          },
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Work Email' },
            value: { kind: 'text', text: 'lin@acme.test' },
          },
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Tax ID' },
            value: { kind: 'text', text: 'TX-99182' },
          },
          { do: 'select', on: { by: 'name', role: 'combobox', name: 'Country' }, option: 'JP' },
        ],
      }),
    )
    timings.act5StepBatchForm.push(act5.ms)

    await instance.open(scope, { tab, destination: { url: `${zoo.origin}/form/onboarding?nav=0` } })
    const act10 = await timed(() =>
      instance.act(scope, {
        tab,
        steps: [
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Company Name' },
            value: { kind: 'text', text: 'Acme Corp' },
          },
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Contact Name' },
            value: { kind: 'text', text: 'Lin Wei' },
          },
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Work Email' },
            value: { kind: 'text', text: 'lin@acme.test' },
          },
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Tax ID' },
            value: { kind: 'text', text: 'TX-99182' },
          },
          { do: 'select', on: { by: 'name', role: 'combobox', name: 'Country' }, option: 'JP' },
          {
            do: 'select',
            on: { by: 'name', role: 'combobox', name: 'Contract Tier' },
            option: 'enterprise',
          },
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Billing City' },
            value: { kind: 'text', text: 'Tokyo' },
          },
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Postal Code' },
            value: { kind: 'text', text: '100-0001' },
          },
          { do: 'click', on: { by: 'name', role: 'checkbox', name: 'Accept NDA' } },
          { do: 'click', on: { by: 'name', role: 'button', name: 'Submit Onboarding' } },
        ],
      }),
    )
    timings.act10StepBatchForm.push(act10.ms)

    // 2c. Large DOM stress (2000 nodes & 6000 nodes) + find / read / act1 / shot
    const d2k = await timed(() =>
      instance.open(scope, {
        tab,
        destination: { url: `${zoo.origin}/stress/dom?nodes=2000&nav=24` },
      }),
    )
    timings.openStressDom2000.push(d2k.ms)
    if (r === 0 && d2k.value.kind === 'done') {
      const names = d2k.value.value.outline.map(i => i.name)
      const targets = ['Filter SKU', 'Approve Final Batch']
      const hit = targets.filter(t => names.some(n => n.includes(t)))
      outlineRecall.push({
        page: '/stress/dom?nodes=2000&nav=24',
        outlineItems: d2k.value.value.outline.length,
        truncatedMore: d2k.value.value.more,
        targetCount: targets.length,
        targetsInOutline: hit.length,
        recall: Number((hit.length / targets.length).toFixed(4)),
        missing: targets.filter(t => !hit.includes(t)),
      })
    }

    const found = await timed(() =>
      instance.find(scope, { tab, query: 'Approve Final Batch', role: 'button' }),
    )
    timings.findElement.push(found.ms)
    const approveRef = found.value.kind === 'done' ? found.value.value.items[0]?.ref : undefined

    const readT = await timed(() =>
      instance.read(scope, { tab, what: 'text', scope: null, cursor: null }),
    )
    timings.readText.push(readT.ms)

    const readS = await timed(() =>
      instance.read(scope, { tab, what: 'structure', scope: null, cursor: null }),
    )
    timings.readStructure.push(readS.ms)

    if (approveRef) {
      const a1 = await timed(() =>
        instance.act(scope, { tab, steps: [{ do: 'click', on: { by: 'ref', ref: approveRef } }] }),
      )
      timings.act1StepClick.push(a1.ms)
    }

    const sh = await timed(() => instance.shot(scope, { tab, scope: null, longSide: 1280 }))
    timings.shotViewport.push(sh.ms)

    const d6k = await timed(() =>
      instance.open(scope, {
        tab,
        destination: { url: `${zoo.origin}/stress/dom?nodes=6000&nav=24` },
      }),
    )
    timings.openStressDom6000.push(d6k.ms)

    const slow = await timed(() =>
      instance.open(scope, {
        tab,
        destination: { url: `${zoo.origin}/stress/dom?nodes=200&nav=4&slow=1500` },
      }),
    )
    timings.openSlowScript1500ms.push(slow.ms)
  }

  // 3. 7-language signInFacts coverage test on real host
  for (const lang of ['en', 'zh', 'fr', 'ru', 'ar', 'ja', 'ko']) {
    await instance.open(scope, { tab, destination: { url: `${zoo.origin}/signin/${lang}` } })
    const res = await instance.signInFacts(scope, { tab })
    if (res.kind !== 'done') {
      signInMatrix.push({
        lang,
        kind: res.kind,
        userDetected: false,
        passDetected: false,
        submitDetected: false,
      })
    } else if (res.value.kind === 'none') {
      signInMatrix.push({
        lang,
        kind: 'none',
        userDetected: false,
        passDetected: false,
        submitDetected: false,
      })
    } else {
      const fieldNames = res.value.fields.map(f => f.name)
      signInMatrix.push({
        lang,
        kind: 'form',
        userDetected: fieldNames.includes('username'),
        passDetected: fieldNames.includes('password'),
        submitDetected: res.value.submit !== null,
      })
    }
  }

  // 4. Canvas & Challenge detection check on real host
  await instance.open(scope, { tab, destination: { url: `${zoo.origin}/challenge/turnstile` } })
  const chalRes = await instance.open(scope, {
    tab,
    destination: { url: `${zoo.origin}/challenge/turnstile` },
  })
  const challengeDetected = chalRes.kind === 'done' ? chalRes.value.challenge : null

  await instance.open(scope, { tab, destination: { url: `${zoo.origin}/canvas/board` } })
  const canvasAct = await instance.act(scope, {
    tab,
    steps: [{ do: 'click', on: { by: 'name', role: 'button', name: 'GREEN START' } }],
  })
  const canvasFlagged = canvasAct.kind === 'done' ? canvasAct.value.canvas : false

  // 5. Duplicate button changesBetween & SPA async unchanged check
  await instance.open(scope, { tab, destination: { url: `${zoo.origin}/spa/tickets` } })
  const cookieClick = await instance.act(scope, {
    tab,
    steps: [{ do: 'click', on: { by: 'name', role: 'button', name: 'Accept Essential Cookies' } }],
  })
  const asyncClickWithoutWait = await instance.act(scope, {
    tab,
    steps: [{ do: 'click', on: { by: 'name', role: 'button', name: 'Load Async Quota Report' } }],
  })

  const report = {
    scorer_version: 'browser-use-v1.0',
    stage: 0,
    tree: TREE,
    commit,
    measuredAt: new Date().toISOString(),
    policy: DEFAULT_BROWSER_POLICY,
    zeroLiteralViolations,
    latencyMs: Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, stats(v)])),
    outlineRecall,
    avgOutlineRecall: Number(
      (outlineRecall.reduce((s, r) => s + r.recall, 0) / Math.max(1, outlineRecall.length)).toFixed(
        4,
      ),
    ),
    signIn7Lang: {
      rows: signInMatrix,
      userRecall: Number(
        (signInMatrix.filter(r => r.userDetected).length / signInMatrix.length).toFixed(4),
      ),
      passRecall: Number(
        (signInMatrix.filter(r => r.passDetected).length / signInMatrix.length).toFixed(4),
      ),
      submitRecall: Number(
        (signInMatrix.filter(r => r.submitDetected).length / signInMatrix.length).toFixed(4),
      ),
      fullFormRecall: Number(
        (
          signInMatrix.filter(r => r.userDetected && r.passDetected && r.submitDetected).length /
          signInMatrix.length
        ).toFixed(4),
      ),
    },
    diagnostics: {
      challengeDetected,
      canvasFlagged,
      spaCookieDismissed:
        cookieClick.kind === 'done' && cookieClick.value.outcomes[0]?.kind === 'done',
      spaAsyncImmediateAppearedCount:
        asyncClickWithoutWait.kind === 'done' ? asyncClickWithoutWait.value.appeared.length : -1,
      spaAsyncImmediateUnchanged:
        asyncClickWithoutWait.kind === 'done' ? asyncClickWithoutWait.value.unchanged : null,
    },
  }

  mkdirSync(dirname(args.out), { recursive: true })
  writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify(report, null, 2))
} finally {
  await instance.release(scope).catch(() => {})
  await instance.stop().catch(() => {})
  await zoo.close().catch(() => {})
}
