// Stage 0 External Dirty-DOM Profiler (osunlp/Mind2Web real-world HTML snapshots on REAL Omne Agent Browser.app).
// Zero LLM calls! Serves 28 real-world dirty HTML snapshots (from 17 distinct real websites) over localhost
// and measures:
//   1. Real `open` latency (P50/P95/max ms) & `find`/`read(structure)` latency on real messy DOMs
//   2. `outlineOf` target-element recall @ default outlineBytes=1000 vs `find(query)` recall
//   3. Truncation ratio (`more / (outline.length + more)`) & CPU hotspot profile for Rust operator prioritization
//
// Usage:
//   node .meta_harness/optimization/browser-use/bench/stage0/run_ext_mind2web.mjs \
//     --split tuning --out /data/browser-use-m1/stage0/ext-mind2web-anchor.json

import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { createDecisionsOracle } from '../stage2/decisions_oracle.mjs'

function parseArgs(argv) {
  const out = {
    tree: '.',
    benchmarksDir: '../omne-harness-benchmarks',
    split: 'tuning',
    out: '/data/browser-use-m1/stage0/ext-mind2web-anchor.json',
    useDecisions: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--tree') out.tree = argv[++i]
    else if (a === '--benchmarks-dir') out.benchmarksDir = argv[++i]
    else if (a === '--split') out.split = argv[++i]
    else if (a === '--out') out.out = argv[++i]
    else if (a === '--use-decisions') out.useDecisions = true
  }
  return out
}

function stats(values) {
  const s = [...values].sort((a, b) => a - b)
  if (s.length === 0) return { n: 0, p50: 0, p95: 0, mean: 0, max: 0 }
  const pick = q => s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))]
  const mean = s.reduce((a, b) => a + b, 0) / s.length
  return {
    n: s.length,
    p50: Number(pick(0.5).toFixed(2)),
    p95: Number(pick(0.95).toFixed(2)),
    mean: Number(mean.toFixed(2)),
    max: Number(s[s.length - 1].toFixed(2)),
  }
}

const args = parseArgs(process.argv.slice(2))
const TREE = resolve(args.tree)
const commit = execFileSync('git', ['-C', TREE, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

const gzPath = join(
  resolve(args.benchmarksDir),
  'browser-use/ext-mind2web-dom',
  `ext-mind2web-dom.${args.split}.jsonl.gz`,
)
const rows = gunzipSync(readFileSync(gzPath))
  .toString('utf8')
  .split('\n')
  .filter(Boolean)
  .map(l => JSON.parse(l))

// Strip external <script>/<link>/<img src="http..."> so snapshots load 100% deterministically offline
// while preserving the EXACT messy real DOM hierarchy, attributes, classes, and ARIA!
function neutralizeExternalResources(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\bsrc\s*=\s*(["'])https?:\/\/[^"']*\1/gi, 'src=""')
}

const pagesById = new Map(rows.map(r => [r.id, neutralizeExternalResources(r.raw_html)]))
const server = createServer((req, res) => {
  const id = (req.url ?? '/').slice(1)
  const html = pagesById.get(id)
  if (!html) {
    res.writeHead(404)
    res.end('not found')
    return
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(html)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${String(server.address().port)}`

const hostBinary = join(
  TREE,
  'apps/agent-browser/out',
  process.arch === 'arm64' ? 'mac-arm64' : 'mac',
  'Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser',
)
if (!existsSync(hostBinary)) throw new Error(`Missing packaged host binary: ${hostBinary}`)

const browserMod = await import(
  pathToFileURL(join(TREE, 'packages/execution/browser/dist/index.js')).href
)
const hostLocalMod = await import(
  pathToFileURL(join(TREE, 'packages/execution/browser-host-local/dist/index.js')).href
)
const { createBrowserInstance, DEFAULT_BROWSER_POLICY, setBrowserDecisionOracle } = browserMod
const { browserBackendFor, serverRun } = hostLocalMod

let decisionsBundle = null
if (args.useDecisions && typeof setBrowserDecisionOracle === 'function') {
  let apiKey = process.env.OPENROUTER_API_KEY?.trim() || ''
  if (!apiKey && existsSync(join(TREE, '.env'))) {
    for (const line of readFileSync(join(TREE, '.env'), 'utf8').split('\n')) {
      if (line.startsWith('OPENROUTER_API_KEY=')) {
        apiKey = line
          .slice('OPENROUTER_API_KEY='.length)
          .trim()
          .replace(/^['"]|['"]$/g, '')
      }
    }
  }
  if (!apiKey) throw new Error('--use-decisions requires OPENROUTER_API_KEY')
  decisionsBundle = createDecisionsOracle({ apiKey })
  setBrowserDecisionOracle(decisionsBundle.oracle)
}

const stateDir = `/data/browser-use-m1/stage0/m2w-state-${Date.now()}`
mkdirSync(stateDir, { recursive: true })
const runId = await serverRun(process.platform, process.pid)
const backend = await browserBackendFor(process.platform, {
  host: () => ({ executable: hostBinary, stateDirectory: stateDir }),
  run: runId,
  clock: () => new Date().toISOString(),
  log: () => {},
})
const instance = createBrowserInstance({
  backend,
  lease: { acquire: async () => 'held', release: async () => {} },
  policy: DEFAULT_BROWSER_POLICY,
  clock: () => new Date().toISOString(),
  incarnation: 'stage0m2w',
  secrets: async () => ({ kind: 'refused', reason: 'no-secret' }),
  tenantIdentity: {
    load: async () => ({ kind: 'loaded', cookies: [] }),
    save: async () => 'saved',
    clear: async () => 'cleared',
  },
})

const scope = 'stage0-m2w-scope'
const openMs = []
const findMs = []
const readStructMs = []
const perSite = []

try {
  // Warm up browser process once so cold-start doesn't skew page #1
  const warm = await instance.open(scope, {
    tab: null,
    destination: { url: `${origin}/${rows[0].id}` },
  })
  if (warm.kind !== 'done') throw new Error(`Warm open failed: ${JSON.stringify(warm)}`)
  const tab = warm.value.tab

  for (const row of rows) {
    const t0 = performance.now()
    const opened = await instance.open(scope, { tab, destination: { url: `${origin}/${row.id}` } })
    const dtOpen = performance.now() - t0
    if (opened.kind !== 'done') {
      perSite.push({
        id: row.id,
        website: row.website,
        html_bytes: row.html_bytes,
        ok: false,
        reason: opened.reason ?? opened.kind,
      })
      continue
    }
    openMs.push(dtOpen)
    const brief = opened.value
    const totalActionable = brief.outline.length + brief.more
    const truncationRatio = totalActionable > 0 ? brief.more / totalActionable : 0

    // Check whether the ground-truth Mind2Web target label appears in default outline
    const rawLabel = (row.target.label || '').trim().toLowerCase()
    const probeToken =
      rawLabel
        .split(/\s+/)
        .filter(w => w.length >= 3)
        .slice(0, 3)
        .join(' ') || rawLabel.slice(0, 24)
    const inOutline =
      probeToken.length > 0 && brief.outline.some(it => it.name.toLowerCase().includes(probeToken))

    // Check find(query) latency and recall
    let inFind = false
    let dtFind = 0
    if (probeToken.length > 0) {
      const tf0 = performance.now()
      const found = await instance.find(scope, { tab, query: probeToken, role: null })
      dtFind = performance.now() - tf0
      findMs.push(dtFind)
      inFind = found.kind === 'done' && found.value.items.length > 0
    }

    // Check read(structure) latency (directly reflects full AXTree traversal + string serialization CPU cost)
    const tr0 = performance.now()
    const st = await instance.read(scope, { tab, what: 'structure', scope: null, cursor: null })
    const dtRead = performance.now() - tr0
    readStructMs.push(dtRead)

    perSite.push({
      id: row.id,
      website: row.website,
      domain: row.domain,
      html_bytes: row.html_bytes,
      ok: true,
      open_ms: Number(dtOpen.toFixed(2)),
      find_ms: Number(dtFind.toFixed(2)),
      read_structure_ms: Number(dtRead.toFixed(2)),
      outline_shown: brief.outline.length,
      outline_more: brief.more,
      total_actionable: totalActionable,
      truncation_ratio: Number(truncationRatio.toFixed(4)),
      target_probe: probeToken,
      in_default_outline: inOutline,
      in_find: inFind,
      structure_has_more_cursor: st.kind === 'done' && st.value.cursor !== null,
    })
  }

  const okRows = perSite.filter(r => r.ok)
  const report = {
    scorer_version: 'browser-use-v1.0',
    track: 'external-mind2web-dirty-dom',
    source: 'osunlp/Mind2Web@17ece8eb (CC-BY-4.0)',
    split: args.split,
    commit,
    measuredAt: new Date().toISOString(),
    policy: DEFAULT_BROWSER_POLICY,
    n_pages: rows.length,
    n_websites: new Set(rows.map(r => r.website)).size,
    avg_html_kb: Number(
      (rows.reduce((s, r) => s + r.html_bytes, 0) / rows.length / 1024).toFixed(1),
    ),
    avg_total_actionable_nodes: Number(
      (okRows.reduce((s, r) => s + r.total_actionable, 0) / Math.max(1, okRows.length)).toFixed(1),
    ),
    avg_outline_shown: Number(
      (okRows.reduce((s, r) => s + r.outline_shown, 0) / Math.max(1, okRows.length)).toFixed(1),
    ),
    avg_truncation_ratio: Number(
      (okRows.reduce((s, r) => s + r.truncation_ratio, 0) / Math.max(1, okRows.length)).toFixed(4),
    ),
    default_outline_target_recall: Number(
      (okRows.filter(r => r.in_default_outline).length / Math.max(1, okRows.length)).toFixed(4),
    ),
    find_target_recall: Number(
      (okRows.filter(r => r.in_find).length / Math.max(1, okRows.length)).toFixed(4),
    ),
    structure_truncated_rate: Number(
      (okRows.filter(r => r.structure_has_more_cursor).length / Math.max(1, okRows.length)).toFixed(
        4,
      ),
    ),
    latencyMs: {
      open_real_dirty_dom: stats(openMs),
      find_real_dirty_dom: stats(findMs),
      read_structure_real_dirty_dom: stats(readStructMs),
    },
    pages: perSite,
  }

  mkdirSync(dirname(args.out), { recursive: true })
  writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify({ ...report, pages: undefined }, null, 2))
} finally {
  await instance.release(scope).catch(() => {})
  await instance.stop().catch(() => {})
  await new Promise(resolve => server.close(() => resolve()))
}
