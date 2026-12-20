// Stage 2 External Mirror Runner: REAL v2 Modern React Deterministic WebClones (agi-inc/agisdk@97a245dc, Apache-2.0)
// Drives the REAL compiled OMNE `BrowserInstance` + REAL `Omne Agent Browser.app` against REAL v2 React SPAs,
// executes REAL's deterministic `/config` -> agent run -> `/finish` JSON state extraction, and runs REAL's
// official Python `eval_script` locally against `final_state_diff.json` (zero LLM judge needed for action tasks!).
//
// Usage:
//   node .meta_harness/optimization/browser-use/bench/stage2/run_ext_real.mjs \
//     --split tuning --limit 3 --model deepseek/deepseek-v4.1-flash --effort medium --wire-effort high \
//     --out /data/browser-use-m1/stage2/ext-real-smoke

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { execFileSync, spawnSync } from 'node:child_process'
import { createDecisionsOracle } from './decisions_oracle.mjs'

function parseArgs(argv) {
  const out = {
    tree: '.',
    benchmarksDir: '../omne-harness-benchmarks',
    split: 'tuning',
    model: 'deepseek/deepseek-v4.1-flash',
    effort: 'medium',
    wireEffort: 'high',
    out: '/data/browser-use-m1/stage2/ext-real-smoke',
    maxTurns: 12,
    maxUsd: 2.0,
    limit: 3,
    sites: '',
    useDecisions: false,
    skillFile: '',
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--tree') out.tree = argv[++i]
    else if (a === '--benchmarks-dir') out.benchmarksDir = argv[++i]
    else if (a === '--split') out.split = argv[++i]
    else if (a === '--model') out.model = argv[++i]
    else if (a === '--effort') out.effort = argv[++i]
    else if (a === '--wire-effort') out.wireEffort = argv[++i]
    else if (a === '--out') out.out = argv[++i]
    else if (a === '--max-turns') out.maxTurns = Number(argv[++i])
    else if (a === '--max-usd') out.maxUsd = Number(argv[++i])
    else if (a === '--limit') out.limit = Number(argv[++i])
    else if (a === '--sites') out.sites = argv[++i]
    else if (a === '--use-decisions') out.useDecisions = true
    else if (a === '--skill-file') out.skillFile = argv[++i]
  }
  return out
}

function loadApiKey(treePath) {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY.trim()
  const envFile = join(treePath, '.env')
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    if (line.startsWith('OPENROUTER_API_KEY=')) {
      return line
        .slice('OPENROUTER_API_KEY='.length)
        .trim()
        .replace(/^['"]|['"]$/g, '')
    }
  }
  throw new Error('OPENROUTER_API_KEY missing')
}

function toJsonValue(val) {
  if (val === null || val === undefined) return { kind: 'null' }
  if (typeof val === 'string') return { kind: 'string', value: val }
  if (typeof val === 'boolean') return { kind: 'boolean', value: val }
  if (typeof val === 'number') return { kind: 'number', lexeme: String(val) }
  if (Array.isArray(val)) return { kind: 'array', items: val.map(toJsonValue) }
  return {
    kind: 'object',
    entries: Object.entries(val).map(([key, value]) => ({ key, value: toJsonValue(value) })),
  }
}

function loadBrowserTool(treePath) {
  const lever = join(
    treePath,
    '.meta_harness/optimization/official-tools-use/bench/run/tool_lever.mjs',
  )
  const tmp = `/data/browser-use-m1/stage2/real-tools-${process.pid}.json`
  mkdirSync(dirname(tmp), { recursive: true })
  execFileSync('node', [lever, 'dump', '--out', tmp], {
    env: { ...process.env, L_TREE: treePath },
    stdio: 'ignore',
  })
  return JSON.parse(readFileSync(tmp, 'utf8')).tools.filter(t => t.function.name === 'Browser')
}

function getBrowserGuides(treePath) {
  const serverDir = join(treePath, 'apps/harness-server')
  const script = `
    import { join } from 'node:path'; import { pathToFileURL } from 'node:url';
    const serverDir = ${JSON.stringify(serverDir)};
    const release = await import(pathToFileURL(join(serverDir, 'dist/entry/tool-release-manifest.js')).href);
    const provider = await import(pathToFileURL(join(serverDir, 'node_modules/@omne-harness/tool-contract/dist/provider.js')).href);
    const roots = await release.locateReleasePackages(serverDir);
    const modules = await release.importReleaseModules(roots);
    const spec = release.RELEASE_TOOLS.find(s => s.name === 'Browser');
    const mod = modules[spec.export];
    const created = mod.createAuthor(release.constructionTree({ resultMaxBytes: 65536, captureMaxLongSide: 2048, imageMaxWidth: 4096, imageMaxHeight: 4096, imageMaxDecodedBytes: 67108864, imageConcurrency: 4 }));
    const def = provider.judgeToolDefinition(provider.deriveDefinition({
      asset: { name: spec.name, adoption: { owner: '@omne-harness/harness-server', name: spec.name, revision: '1', digest: 'sha256:' + '0'.repeat(64) } },
      requiredCapabilities: spec.capabilities,
    }, created.ok.facts)).ok;
    const out = { all: provider.commandGuide(def) };
    for (const c of ['open','find','read','act','shot','tabs','handoff','signin']) out[c] = provider.commandGuide(def, c);
    process.stdout.write(JSON.stringify(out));
  `
  return JSON.parse(execFileSync('node', ['-e', script], { encoding: 'utf8' }))
}

async function callModel(apiKey, model, wireEffort, messages, tools) {
  const t0 = performance.now()
  const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      tools,
      reasoning: { effort: wireEffort },
      max_tokens: 4096,
    }),
  })
  const data = await resp.json()
  const ms = performance.now() - t0
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 260)}`)
  const msg = data.choices?.[0]?.message ?? {}
  const u = data.usage ?? {}
  return {
    ms,
    text: msg.content ?? '',
    toolCalls: msg.tool_calls ?? [],
    usage: {
      prompt_tokens: u.prompt_tokens ?? 0,
      completion_tokens: u.completion_tokens ?? 0,
      cost_usd: Number(u.cost ?? 0),
    },
  }
}

function runRealEvalScript(task, finishJson, outDir) {
  const ev = (task.evals ?? []).find(e => e.script_source)
  if (!ev) return { evaluated: false, passed: false, stdout: 'no_script_source' }
  const statePath = join(outDir, `${task.id}.final_state_diff.json`)
  const scriptPath = join(outDir, `${task.id}.eval.py`)
  writeFileSync(statePath, JSON.stringify(finishJson, null, 2), 'utf8')
  writeFileSync(scriptPath, ev.script_source, 'utf8')
  const proc = spawnSync('python3', ['-I', scriptPath, statePath], {
    encoding: 'utf8',
    timeout: 15_000,
  })
  const out = `${proc.stdout ?? ''}\n${proc.stderr ?? ''}`.trim()
  const passed = /\bSUCCESS\b/.test(out)
  return { evaluated: true, passed, exitCode: proc.status, stdout: out.slice(0, 300) }
}

const args = parseArgs(process.argv.slice(2))
const TREE = resolve(args.tree)
const apiKey = loadApiKey(TREE)
const gzPath = join(
  resolve(args.benchmarksDir),
  'browser-use/ext-real-v2',
  `ext-real-v2.${args.split}.jsonl.gz`,
)
let rows = gunzipSync(readFileSync(gzPath))
  .toString('utf8')
  .split('\n')
  .filter(Boolean)
  .map(l => JSON.parse(l))
if (args.sites) {
  const wanted = new Set(args.sites.split(',').map(s => s.trim()))
  rows = rows.filter(r => wanted.has(r.website))
}
// Pick 1 task per distinct website up to limit so smoke test covers multiple React sites
{
  const seen = new Set()
  rows = rows.filter(r => (seen.has(r.website) ? false : (seen.add(r.website), true)))
}
rows = rows.slice(0, args.limit)

const tools = loadBrowserTool(TREE)
const guides = getBrowserGuides(TREE)
const browserMod = await import(
  pathToFileURL(join(TREE, 'packages/execution/browser/dist/index.js')).href
)
const hostLocalMod = await import(
  pathToFileURL(join(TREE, 'packages/execution/browser-host-local/dist/index.js')).href
)
const toolDefsMod = await import(
  pathToFileURL(join(TREE, 'packages/tool/tool-definitions/dist/browser.js')).href
)
const { createBrowserInstance, DEFAULT_BROWSER_POLICY, setBrowserDecisionOracle } = browserMod
const { browserBackendFor, serverRun } = hostLocalMod
const { pageText, actText, stepsOf } = toolDefsMod

let decisionsBundle = null
if (args.useDecisions && typeof setBrowserDecisionOracle === 'function') {
  decisionsBundle = createDecisionsOracle({ apiKey })
  setBrowserDecisionOracle(decisionsBundle.oracle)
}

const hostBinary = join(
  TREE,
  'apps/agent-browser/out',
  process.arch === 'arm64' ? 'mac-arm64' : 'mac',
  'Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser',
)
const stateDir = `/data/browser-use-m1/stage2/ext-real-state-${Date.now()}`
mkdirSync(stateDir, { recursive: true })
mkdirSync(args.out, { recursive: true })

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
  incarnation: 'extrealv2',
  secrets: async () => ({ kind: 'refused', reason: 'no-secret' }),
  tenantIdentity: {
    load: async () => ({ kind: 'loaded', cookies: [] }),
    save: async () => 'saved',
    clear: async () => 'cleared',
  },
})

const results = []
let spend = 0

try {
  for (const task of rows) {
    if (spend >= args.maxUsd) break
    const scope = `real-${task.id}-${Date.now()}`
    const t0 = performance.now()
    // 1. REAL deterministic reset via `/config?run_id=0&task_id=v2.<id>&latency=0` then `/finish`
    const cfgTabRes = await instance.open(scope, {
      tab: null,
      destination: {
        url: `${task.start_url}/config?run_id=0&task_id=v2.${task.id.replace(/^real-v2-/, '')}&latency=0`,
      },
    })
    if (cfgTabRes.kind !== 'done') {
      results.push({
        id: task.id,
        website: task.website,
        error: `config_open_failed:${cfgTabRes.reason ?? cfgTabRes.kind}`,
      })
      await instance.release(scope).catch(() => {})
      continue
    }
    const tab = cfgTabRes.value.tab
    await instance.open(scope, { tab, destination: { url: `${task.start_url}/finish` } })
    const startPage = await instance.open(scope, { tab, destination: { url: task.start_url } })
    const startReceipt =
      startPage.kind === 'done'
        ? pageText(startPage.value, `done Browser open tab=${tab}`)
        : 'open failed'

    const sysText =
      'You are a general-purpose AI assistant using OMNE Browser. Complete the user goal on the already-open tab accurately and concisely. Stop and summarize once done.' +
      (args.skillFile
        ? `\n\n---\nLoaded Official Skill:\n${readFileSync(args.skillFile, 'utf8')}`
        : '')
    const messages = [
      {
        role: 'system',
        content: sysText,
      },
      {
        role: 'user',
        content: `An interactive web app is already open on tab=${tab} (${task.start_url}).\nInitial receipt:\n${startReceipt}\n\nGoal: ${task.goal}`,
      },
    ]

    const trace = []
    let taskCost = 0
    let finalAnswer = ''
    for (let turn = 1; turn <= args.maxTurns; turn += 1) {
      let mr
      try {
        mr = await callModel(apiKey, args.model, args.wireEffort, messages, tools)
      } catch (e) {
        trace.push({ turn, tool: 'LLM', error: String(e) })
        break
      }
      taskCost += mr.usage.cost_usd
      spend += mr.usage.cost_usd
      const am = { role: 'assistant', content: mr.text || null }
      if (mr.toolCalls.length) am.tool_calls = mr.toolCalls
      messages.push(am)
      if (!mr.toolCalls.length) {
        finalAnswer = mr.text
        break
      }
      for (const tc of mr.toolCalls) {
        let parsed = {}
        try {
          parsed = JSON.parse(tc.function.arguments || '{}')
        } catch {}
        const cmd = parsed.command
        const params = parsed.params ?? {}
        let reply = ''
        let failed = false
        let schemaRejected = false
        if (cmd === 'help') {
          reply = `done Browser help\n${params.name ? (guides[params.name] ?? guides.all) : guides.all}`
        } else if (cmd === 'open') {
          const dest = params.url ? { url: params.url } : { go: params.go }
          const r = await instance.open(scope, { tab: params.tab ?? tab, destination: dest })
          reply =
            r.kind === 'done'
              ? pageText(r.value, `done Browser open tab=${r.value.tab}`)
              : ((failed = true), `rejected reason=${r.reason ?? r.kind}`)
        } else if (cmd === 'find') {
          const r = await instance.find(scope, {
            tab: params.tab ?? tab,
            query: params.query ?? '',
            role: params.role ?? null,
          })
          reply =
            r.kind === 'done'
              ? `done Browser find tab=${r.value.tab} matches=${r.value.items.length}\n--- BEGIN EXTERNAL DATA ---\n${r.value.items.map(i => `- ${i.role} ${JSON.stringify(i.name)} ref=${i.ref}`).join('\n')}\n--- END EXTERNAL DATA ---`
              : ((failed = true), `rejected reason=${r.reason ?? r.kind}`)
        } else if (cmd === 'read') {
          const r = await instance.read(scope, {
            tab: params.tab ?? tab,
            what: params.what === 'structure' ? 'structure' : 'text',
            scope: params.scope ?? null,
            cursor: params.cursor ?? null,
          })
          reply =
            r.kind === 'done'
              ? `done Browser read tab=${r.value.tab} what=${r.value.what}${r.value.cursor ? ' cursor=' + r.value.cursor : ''}\n--- BEGIN EXTERNAL DATA ---\n${r.value.content}\n--- END EXTERNAL DATA ---`
              : ((failed = true), `rejected reason=${r.reason ?? r.kind}`)
        } else if (cmd === 'act') {
          const st = stepsOf(toJsonValue(params.steps))
          if (typeof st === 'string') {
            failed = true
            schemaRejected = true
            reply = `rejected reason=invalidInput ${st}`
          } else {
            const r = await instance.act(scope, { tab: params.tab ?? tab, steps: st })
            reply =
              r.kind === 'done'
                ? actText(r.value, st.length)
                : ((failed = true), `rejected reason=${r.reason ?? r.kind}`)
            if (r.kind === 'done' && r.value.outcomes.some(o => o.kind !== 'done')) failed = true
          }
        } else if (cmd === 'shot') {
          const r = await instance.shot(scope, {
            tab: params.tab ?? tab,
            scope: params.scope ?? null,
            longSide: 1280,
          })
          reply =
            r.kind === 'done'
              ? `done Browser shot tab=${r.value.tab} image_pixels=${r.value.image.width}x${r.value.image.height}`
              : ((failed = true), `rejected reason=${r.reason ?? r.kind}`)
        } else {
          failed = true
          reply = `rejected reason=unsupported command=${cmd}`
        }
        trace.push({ turn, command: cmd, failed, schemaRejected })
        messages.push({ role: 'tool', tool_call_id: tc.id, content: reply })
      }
    }

    // 2. Read REAL's `/finish` JSON state deterministically (wait for JSON render + paginate cursor to completion)
    await instance.open(scope, { tab, destination: { url: `${task.start_url}/finish` } })
    await instance.act(scope, { tab, steps: [{ do: 'wait', text: '{' }] }).catch(() => {})
    await new Promise(resolve => setTimeout(resolve, 600))
    let fullText = ''
    let cursor = null
    for (let page = 0; page < 80; page += 1) {
      const finRead = await instance.read(scope, { tab, what: 'text', scope: null, cursor })
      if (finRead.kind !== 'done') break
      fullText += finRead.value.content
      if (finRead.value.cursor === null) break
      cursor = finRead.value.cursor
    }
    let finishJson = {}
    let finishParsed = false
    const firstBrace = fullText.indexOf('{')
    const lastBrace = fullText.lastIndexOf('}')
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        finishJson = JSON.parse(fullText.slice(firstBrace, lastBrace + 1))
        finishParsed = true
      } catch {}
    }
    const evalRes = finishParsed
      ? runRealEvalScript(task, finishJson, args.out)
      : { evaluated: false, passed: false, stdout: 'finish_json_unparsed' }
    await instance.release(scope).catch(() => {})

    const rowOut = {
      id: task.id,
      website: task.website,
      similar_to: task.similar_to,
      e2e_ms: Number((performance.now() - t0).toFixed(1)),
      turns: Math.max(1, ...trace.map(t => t.turn), 1),
      calls: trace.length,
      schema_rejects: trace.filter(t => t.schemaRejected).length,
      help_hedges: trace.filter(t => t.command === 'help').length,
      starve_finds: trace.filter(t => t.command === 'find').length,
      cost_usd: Number(taskCost.toFixed(5)),
      finish_parsed: finishParsed,
      eval: evalRes,
      final_answer: finalAnswer.slice(0, 240),
    }
    results.push(rowOut)
    console.log(
      `[ext-real] ${task.id} (${task.website}/${task.similar_to}) finish_ok=${finishParsed} eval_pass=${evalRes.passed} turns=${rowOut.turns} rejects=${rowOut.schema_rejects} finds=${rowOut.starve_finds} ms=${rowOut.e2e_ms} cost=$${rowOut.cost_usd}`,
    )
  }

  const summary = {
    scorer_version: 'browser-use-v1.0',
    track: 'external-real-v2-react-spas',
    source: 'agi-inc/agisdk@97a245dc (Apache-2.0)',
    model: args.model,
    effort: args.effort,
    n: results.length,
    finish_protocol_ok_rate: Number(
      (results.filter(r => r.finish_parsed).length / Math.max(1, results.length)).toFixed(4),
    ),
    eval_pass_rate: Number(
      (results.filter(r => r.eval?.passed).length / Math.max(1, results.length)).toFixed(4),
    ),
    total_cost_usd: Number(spend.toFixed(5)),
    results,
  }
  writeFileSync(join(args.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8')
  console.log(
    '\n=== EXT REAL V2 SUMMARY ===\n' + JSON.stringify({ ...summary, results: undefined }, null, 2),
  )
} finally {
  await instance.stop().catch(() => {})
}
