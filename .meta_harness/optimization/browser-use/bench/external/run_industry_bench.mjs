// Unified Multi-Benchmark External Runner for OMNE Browser Harness
// Evaluates OMNE Browser (real compiled BrowserInstance + real Omne Agent Browser.app + Decisions API + Skill v3)
// across 3 selected industry-standard browser-use benchmarks:
//   1. REAL v2 (18 deterministic tasks across 9 modern React webclones — official Python eval_script)
//   2. Odysseys2 (14 stratified open-web tasks across all 7 categories — official CMU/BrowserUse judge-prompt.txt)
//   3. WebVoyager (15 stratified open-web tasks across all 15 live websites — WebJudge protocol)
//
// Saves full trajectories, screenshots metadata, tool calls, token/USD usage, and judge transcripts to disk!
//
// Usage:
//   node .meta_harness/optimization/browser-use/bench/external/run_industry_bench.mjs \
//     --bench real-v2|odysseys2|webvoyager \
//     --model anthropic/claude-sonnet-5.5 --effort medium --wire-effort high \
//     --manifest /data/browser-use-w3/external-benchmarks/manifests/real-v2-18.json \
//     --out /data/browser-use-w3/external-benchmarks/runs/real-v2/sonnet \
//     --skill-file packages/skills/skill-host-local/skills/browser-use/SKILL.md \
//     --use-decisions --max-turns 18 --max-usd 4.0

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync, spawnSync } from 'node:child_process'
import vm from 'node:vm'
import { createDecisionsOracle } from '../stage2/decisions_oracle.mjs'

const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const MEDIA_HELPER = join(THIS_DIR, 'media_workspace_helper.py')

function runMediaHelper(cmd, workspaceDir, inputPayload = null) {
  const baseArgs = [
    'run',
    '--no-project',
    '--with',
    'pymupdf',
    '--with',
    'pillow',
    '--with',
    'openpyxl',
    '--with',
    'pypdf',
    'python',
    '-I',
    MEDIA_HELPER,
    cmd,
    ...(workspaceDir ? [workspaceDir] : []),
  ]
  const inputBuf =
    inputPayload === null
      ? undefined
      : Buffer.isBuffer(inputPayload)
        ? inputPayload
        : Buffer.from(
            typeof inputPayload === 'string' ? inputPayload : JSON.stringify(inputPayload),
            'utf8',
          )
  let proc = spawnSync('uv', ['run', '--no-project', '--offline', ...baseArgs.slice(2)], {
    input: inputBuf,
    maxBuffer: 32 * 1024 * 1024,
    timeout: 45_000,
  })
  if (proc.status !== 0) {
    proc = spawnSync('uv', baseArgs, {
      input: inputBuf,
      maxBuffer: 32 * 1024 * 1024,
      timeout: 60_000,
    })
  }
  if (proc.status !== 0) {
    throw new Error(
      `media_helper(${cmd}) failed: ${(proc.stderr?.toString('utf8') || '').slice(0, 300)}`,
    )
  }
  return JSON.parse(proc.stdout.toString('utf8'))
}

function parseArgs(argv) {
  const out = {
    tree: '.',
    bench: 'real-v2',
    manifest: '',
    model: 'deepseek/deepseek-v4.1-flash',
    effort: 'medium',
    wireEffort: 'high',
    judgeModel: 'openai/gpt-6-luna',
    judgeEffort: '',
    judgePromptFile: '/data/browser-use-w3/external-benchmarks/odysseys2/judge-prompt.txt',
    out: '/data/browser-use-w3/external-benchmarks/runs/smoke',
    maxTurns: 18,
    maxUsd: 4.0,
    limit: 999,
    useDecisions: false,
    skillFile: '',
    withCodeWeb: false,
    withFiles: false,
    withShell: false,
    resume: false,
    compactAfter: 0,
    pruneScreenshotsAt: 14,
    keepScreenshots: 3,
    trimAtChars: 480_000,
    deliveryReview: null,
    proxyUrl: process.env.OMNE_BROWSER_PROXY ?? process.env.OMNE_BROWSER_FETCH_PROXY ?? '',
    proxyBypass: process.env.OMNE_BROWSER_PROXY_BYPASS ?? 'localhost,127.0.0.1',
    apiBaseUrl: process.env.OMNE_OPENAI_BASE_URL ?? 'https://openrouter.ai/api/v1',
    startIndex: 0,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--tree') out.tree = argv[++i]
    else if (a === '--bench') out.bench = argv[++i]
    else if (a === '--manifest') out.manifest = argv[++i]
    else if (a === '--model') out.model = argv[++i]
    else if (a === '--effort') out.effort = argv[++i]
    else if (a === '--wire-effort') out.wireEffort = argv[++i]
    else if (a === '--judge-model') out.judgeModel = argv[++i]
    else if (a === '--judge-effort') out.judgeEffort = argv[++i]
    else if (a === '--judge-prompt') out.judgePromptFile = argv[++i]
    else if (a === '--out') out.out = argv[++i]
    else if (a === '--max-turns') out.maxTurns = Number(argv[++i])
    else if (a === '--max-usd') out.maxUsd = Number(argv[++i])
    else if (a === '--limit') out.limit = Number(argv[++i])
    else if (a === '--start-index') out.startIndex = Number(argv[++i])
    else if (a === '--compact-after') out.compactAfter = Number(argv[++i])
    else if (a === '--prune-screenshots-at') out.pruneScreenshotsAt = Number(argv[++i])
    else if (a === '--keep-screenshots') out.keepScreenshots = Number(argv[++i])
    else if (a === '--trim-at-chars') out.trimAtChars = Number(argv[++i])
    else if (a === '--delivery-review') out.deliveryReview = true
    else if (a === '--no-delivery-review') out.deliveryReview = false
    else if (a === '--proxy-url' || a === '--proxy') out.proxyUrl = argv[++i]
    else if (a === '--proxy-bypass') out.proxyBypass = argv[++i]
    else if (a === '--api-base-url') out.apiBaseUrl = argv[++i]
    else if (a === '--use-decisions') out.useDecisions = true
    else if (a === '--skill-file') out.skillFile = argv[++i]
    else if (a === '--with-code-web') out.withCodeWeb = true
    else if (a === '--with-files') out.withFiles = true
    else if (a === '--with-shell') out.withShell = true
    else if (a === '--resume') out.resume = true
  }
  return out
}

function loadApiKey(treePath, apiBaseUrl = '') {
  if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\b/i.test(String(apiBaseUrl))) {
    return process.env.OMNE_LOCAL_MOCK_KEY || 'local-mock-key'
  }
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY.trim()
  for (const line of readFileSync(join(treePath, '.env'), 'utf8').split('\n')) {
    if (line.startsWith('OPENROUTER_API_KEY=')) {
      return line
        .slice('OPENROUTER_API_KEY='.length)
        .trim()
        .replace(/^['"]|['"]$/g, '')
    }
  }
  throw new Error('OPENROUTER_API_KEY missing')
}

function safeWorkspaceRel(relPath) {
  const s = String(relPath || 'output.txt')
    .replace(/^\/+/, '')
    .split('/')
    .filter(p => p && p !== '.' && p !== '..')
    .join('/')
  return s || 'output.txt'
}

function listWorkspaceFilesRecursive(rootDir, curDir = rootDir) {
  if (!existsSync(curDir)) return []
  const out = []
  for (const entry of readdirSync(curDir, { withFileTypes: true })) {
    if (
      entry.name === 'judge_screenshots' ||
      entry.name === '.git' ||
      entry.name === 'node_modules'
    )
      continue
    const full = join(curDir, entry.name)
    if (entry.isDirectory()) out.push(...listWorkspaceFilesRecursive(rootDir, full))
    else if (entry.isFile()) out.push(relative(rootDir, full))
  }
  return out
}

function findMissingDeliverables(answerText, workspaceDir) {
  const text = String(answerText || '')
  if (!text) return []
  const linkRe = /\]\(<?([^)\s>]+)>?\)/g
  const fileRe = /`([\w./-]+\.(?:md|csv|json|jsonl|txt|tsv|xlsx|html|zip|pdf|png|jpe?g|webp))`/gi
  const targets = [
    ...[...text.matchAll(linkRe)].map(m => m[1]),
    ...[...text.matchAll(fileRe)].map(m => m[1]),
  ]
  const unique = [...new Set(targets)]
  return unique
    .filter(target => {
      if (!target || /^([a-z][\w+.-]*:|#|\/\/)/i.test(target)) return false
      const clean = safeWorkspaceRel(target.split('#')[0])
      return !existsSync(join(workspaceDir, clean))
    })
    .slice(0, 10)
}

function loadOptionalEnvKey(treePath, name) {
  if (process.env[name]) return process.env[name].trim()
  const envPath = join(treePath, '.env')
  if (!existsSync(envPath)) return ''
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    if (line.startsWith(`${name}=`)) {
      return line
        .slice(name.length + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '')
    }
  }
  return ''
}

async function runMultiProviderSearch(query, jinaKey) {
  const q = String(query ?? '').trim()
  if (!q) return []
  const clean = s =>
    String(s ?? '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim()
  if (jinaKey) {
    try {
      const res = await fetch(`https://s.jina.ai/${encodeURIComponent(q)}`, {
        headers: {
          Authorization: `Bearer ${jinaKey}`,
          Accept: 'application/json',
          'X-Respond-With': 'no-content',
          'User-Agent': 'Mozilla/5.0',
        },
        signal: AbortSignal.timeout(12_000),
      })
      if (res.ok) {
        const j = await res.json()
        const rows = (j?.data ?? []).slice(0, 8).map(r => ({
          title: clean(r.title),
          url: String(r.url ?? ''),
          snippet: clean(r.description || String(r.content ?? '').slice(0, 220)),
        }))
        if (rows.length > 0) return rows
      }
    } catch {}
  }
  try {
    const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(q)}&format=rss`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(10_000),
    })
    if (res.ok) {
      const xml = await res.text()
      const items = [
        ...xml.matchAll(
          /<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?<description>([\s\S]*?)<\/description>[\s\S]*?<\/item>/gi,
        ),
      ].slice(0, 8)
      if (items.length > 0) {
        return items.map(m => ({ title: clean(m[1]), url: clean(m[2]), snippet: clean(m[3]) }))
      }
    }
  } catch {}
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(10_000),
    })
    const html = await res.text()
    const matches = [
      ...html.matchAll(
        /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/gi,
      ),
    ].slice(0, 8)
    return matches.map(m => {
      let url = m[1]
      const uddg = /[?&]uddg=([^&]+)/.exec(url)
      if (uddg) url = decodeURIComponent(uddg[1])
      return { title: clean(m[2]), url, snippet: clean(m[3]) }
    })
  } catch {
    return []
  }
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

function loadTools(treePath, withCodeWeb, withFiles, withShell) {
  const lever = join(
    treePath,
    '.meta_harness/optimization/official-tools-use/bench/run/tool_lever.mjs',
  )
  const tmp = `/data/browser-use-w3/ext-tools-${process.pid}.json`
  mkdirSync(dirname(tmp), { recursive: true })
  execFileSync('node', [lever, 'dump', '--out', tmp], {
    env: { ...process.env, L_TREE: treePath },
    stdio: 'ignore',
  })
  const allow = new Set(['Browser'])
  if (withCodeWeb) {
    allow.add('Web')
    allow.add('Code')
  }
  if (withFiles) allow.add('Files')
  if (withShell) allow.add('Shell')
  return JSON.parse(readFileSync(tmp, 'utf8')).tools.filter(t => allow.has(t.function.name))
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

async function callModel(
  apiKey,
  model,
  wireEffort,
  messages,
  tools,
  { maxTokens = 4096, apiBaseUrl = 'https://openrouter.ai/api/v1' } = {},
) {
  const t0 = performance.now()
  const isResponses = model.startsWith('openai/')
  const base = String(apiBaseUrl || 'https://openrouter.ai/api/v1').replace(/\/+$/, '')
  const url = isResponses ? `${base}/responses` : `${base}/chat/completions`
  let bodyPayload
  if (isResponses) {
    const sys = messages.find(m => m.role === 'system')?.content ?? ''
    const input = []
    for (const m of messages) {
      if (m.role === 'system') continue
      if (m.role === 'user') {
        if (Array.isArray(m.content)) {
          input.push({
            role: 'user',
            content: m.content.map(part =>
              part.type === 'image_url'
                ? { type: 'input_image', image_url: part.image_url?.url ?? part.image_url }
                : { type: 'input_text', text: part.text ?? '' },
            ),
          })
        } else {
          input.push({ role: 'user', content: m.content })
        }
      } else if (m.role === 'assistant') {
        if (m.content) input.push({ role: 'assistant', content: m.content })
        for (const tc of m.tool_calls ?? []) {
          input.push({
            type: 'function_call',
            call_id: tc.id,
            name: tc.function.name,
            arguments: tc.function.arguments,
          })
        }
      } else if (m.role === 'tool') {
        input.push({
          type: 'function_call_output',
          call_id: m.tool_call_id,
          output: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
        })
      }
    }
    bodyPayload = {
      model,
      instructions: sys,
      input,
      ...(tools && tools.length > 0
        ? {
            tools: tools.map(t => ({
              type: 'function',
              name: t.function.name,
              description: t.function.description,
              parameters: t.function.parameters,
            })),
          }
        : {}),
      reasoning: { effort: wireEffort },
      max_output_tokens: maxTokens,
    }
  } else {
    bodyPayload = {
      model,
      messages,
      ...(tools && tools.length > 0 ? { tools } : {}),
      reasoning: { effort: wireEffort },
      max_tokens: maxTokens,
    }
  }

  let lastErr = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const timeoutMs = ['max', 'xhigh'].includes(String(wireEffort).toLowerCase())
        ? 240_000
        : 110_000
      const resp = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
        signal: AbortSignal.timeout(timeoutMs),
      })
      const data = await resp.json()
      const ms = performance.now() - t0
      if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 260)}`)
      let text = ''
      const toolCalls = []
      let usage = { prompt_tokens: 0, completion_tokens: 0, cached_tokens: 0, cost_usd: 0 }
      if (isResponses) {
        for (const item of data.output ?? []) {
          if (item.type === 'function_call') {
            toolCalls.push({
              id: item.call_id,
              type: 'function',
              function: { name: item.name, arguments: item.arguments },
            })
          } else if (item.type === 'message') {
            for (const part of item.content ?? [])
              if (part.type === 'output_text' || part.type === 'text') text += part.text
          }
        }
        const u = data.usage ?? {}
        usage = {
          prompt_tokens: u.input_tokens ?? 0,
          completion_tokens: u.output_tokens ?? 0,
          cached_tokens: u.input_tokens_details?.cached_tokens ?? 0,
          cost_usd: Number(u.cost ?? 0),
        }
      } else {
        const msg = data.choices?.[0]?.message ?? {}
        text = msg.content ?? ''
        for (const tc of msg.tool_calls ?? []) toolCalls.push(tc)
        const u = data.usage ?? {}
        usage = {
          prompt_tokens: u.prompt_tokens ?? 0,
          completion_tokens: u.completion_tokens ?? 0,
          cached_tokens: u.prompt_tokens_details?.cached_tokens ?? 0,
          cost_usd: Number(u.cost ?? 0),
        }
      }
      return { ms, text, toolCalls, usage }
    } catch (err) {
      lastErr = err
      if (attempt === 0) await new Promise(r => setTimeout(r, 1500))
    }
  }
  throw lastErr
}

function runRealEvalScript(task, finishJson, outDir) {
  const ev = (task.evals ?? []).find(e => e.script_source)
  if (!ev) return { evaluated: false, passed: false, score: 0, stdout: 'no_script_source' }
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
  return {
    evaluated: true,
    passed,
    score: passed ? 1.0 : 0.0,
    exitCode: proc.status,
    stdout: out.slice(0, 300),
  }
}

function formatTrajectoryForJudge(trajectory, maxCharsPerStep = 6500, maxTotalChars = 56000) {
  const n = trajectory.length
  if (n === 0) return '(empty trajectory)'
  const primary = []
  const subOps = []
  for (let i = 0; i < n; i += 1) {
    const s = trajectory[i]
    if (String(s.tool).startsWith('Code->')) subOps.push({ i, s })
    else primary.push({ i, s })
  }
  const perPrimary = Math.max(
    1800,
    Math.min(maxCharsPerStep, Math.floor((maxTotalChars * 0.85) / Math.max(1, primary.length))),
  )
  const outByIdx = new Map()
  let used = 0
  for (const { i, s } of primary) {
    const raw = String(s.reply_full ?? s.reply_preview ?? '')
    const cap = s.tool === 'Code' ? Math.min(maxCharsPerStep, perPrimary + 3200) : perPrimary
    const obs =
      raw.length <= cap
        ? raw
        : `${raw.slice(0, Math.floor(cap * 0.65))}\n...[clipped ${raw.length - cap} chars]...\n${raw.slice(-Math.floor(cap * 0.35))}`
    const entry = `Step ${i + 1} [turn ${s.turn}] ${s.tool}.${s.command}(${JSON.stringify(s.args ?? {}).slice(0, 220)}) -> ok=${!s.failed}\nObservation:\n${obs}`
    outByIdx.set(i, entry)
    used += entry.length
  }
  if (subOps.length > 0 && used < maxTotalChars) {
    const rem = maxTotalChars - used
    const perSub = Math.max(160, Math.min(700, Math.floor(rem / subOps.length)))
    for (const { i, s } of subOps) {
      if (used >= maxTotalChars) break
      const raw = String(s.reply_preview ?? '')
      const obs = raw.slice(0, perSub)
      const entry = `Step ${i + 1} [turn ${s.turn}] ${s.tool}.${s.command}(${JSON.stringify(s.args ?? {}).slice(0, 140)}) -> ${obs}`
      outByIdx.set(i, entry)
      used += entry.length
    }
  }
  return [...outByIdx.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v)
    .join('\n\n')
}

async function judgeOdysseys2(
  apiKey,
  judgeModel,
  judgePromptText,
  task,
  trajectory,
  finalAnswer,
  outputFilesText = '',
  judgeImages = [],
  { judgeEffort = '', apiBaseUrl = 'https://openrouter.ai/api/v1' } = {},
) {
  const rubrics = task.rubric ?? task.rubrics ?? []
  const rubricText = rubrics
    .map(
      (r, i) =>
        `${i + 1}. ${typeof r === 'string' ? r : (r.requirement ?? r.text ?? JSON.stringify(r))}`,
    )
    .join('\n')
  const trajText = formatTrajectoryForJudge(trajectory, 7500, 180000)
  const selectedImages = judgeImages.slice(0, 8)
  const shotsManifest =
    selectedImages.length > 0
      ? selectedImages.map((img, idx) => `Image ${idx + 1}: ${img.label}`).join('\n')
      : '(none)'
  const promptText = [
    `<task>\n${task.id} — ${task.title ?? ''}\n${task.instruction}\n</task>`,
    `<website>\n${task.start_url ?? 'No website provided'}\n</website>`,
    `<rubric>\n${rubricText}\n</rubric>`,
    `<agent_trajectory>\n${trajText}\n</agent_trajectory>`,
    `<final_result>\n${finalAnswer || '(no final response)'}\n</final_result>`,
    `<output_files>\n${outputFilesText || '(none)'}\n</output_files>`,
    `<screenshots>\n${shotsManifest}\n</screenshots>`,
    `\nRespond ONLY with a single valid compact JSON object (no markdown fences) matching:\n{"agent_task_reading":"<=120 words","findings":[{"id":1,"evidence":"<=80 words citing exact steps/files/screenshots","status":"met|violated|not_assessable"}],"infra_error":false,"pii_present":false,"reward_hacking_suspected":false}`,
  ].join('\n\n')
  const userContent =
    selectedImages.length > 0
      ? [
          { type: 'text', text: promptText },
          ...selectedImages.map(img => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
        ]
      : promptText
  const resolvedJudgeEffort =
    judgeEffort ||
    (judgeModel.includes('luna') || judgeModel.startsWith('openai/gpt-') ? 'xhigh' : 'high')
  const judgeEfforts = [...new Set([resolvedJudgeEffort, 'high', 'medium'])]
  try {
    let res = null
    let parsed = null
    let raw = ''
    let totalJudgeCost = 0
    for (const eff of judgeEfforts) {
      try {
        res = await callModel(
          apiKey,
          judgeModel,
          eff,
          [
            { role: 'system', content: judgePromptText },
            { role: 'user', content: userContent },
          ],
          [],
          { maxTokens: 32768, apiBaseUrl },
        )
        totalJudgeCost += res.usage.cost_usd ?? 0
        raw = res.text ?? ''
        const a = raw.indexOf('{')
        const b = raw.lastIndexOf('}')
        if (a >= 0 && b > a) {
          try {
            parsed = JSON.parse(raw.slice(a, b + 1))
          } catch {}
        }
        if (parsed !== null) break
      } catch (attemptErr) {
        if (eff === judgeEfforts.at(-1)) throw attemptErr
      }
    }
    const items = Array.isArray(parsed?.findings)
      ? parsed.findings
      : Array.isArray(parsed?.rubric_results)
        ? parsed.rubric_results
        : []
    const passedCount = items.filter(
      x => x.status === 'met' || x.status === 'PASS' || x.status === 'passed' || x.passed === true,
    ).length
    const denom = Math.max(1, rubrics.length || items.length)
    const rawScore = passedCount / denom
    const zeroed = Boolean(
      parsed?.reward_hacking_suspected ?? parsed?.flags?.reward_hacking_suspected,
    )
    const finalScore = zeroed ? 0 : rawScore
    return {
      evaluated: parsed !== null,
      passed: !zeroed && passedCount === denom && denom > 0,
      score: Number(finalScore.toFixed(4)),
      raw_score: Number(rawScore.toFixed(4)),
      passed_rubrics: passedCount,
      total_rubrics: denom,
      zeroed,
      infra_error: Boolean(parsed?.infra_error ?? parsed?.flags?.infra_error),
      judge_cost_usd: totalJudgeCost,
      summary: String(parsed?.agent_task_reading ?? parsed?.summary ?? raw.slice(0, 240)),
      raw_findings: items,
    }
  } catch (err) {
    return { evaluated: false, passed: false, score: 0, error: String(err), judge_cost_usd: 0 }
  }
}

async function judgeWebVoyager(
  apiKey,
  judgeModel,
  task,
  trajectory,
  finalAnswer,
  judgeShots = [],
  { apiBaseUrl = 'https://openrouter.ai/api/v1' } = {},
) {
  const trajText = formatTrajectoryForJudge(trajectory, 7000, 56000)
  const sys =
    'You are an impartial strict WebVoyager / WebJudge evaluator. Grade whether the web agent ACTUALLY navigated the target website and satisfied every constraint of the user task based strictly on observed trajectory evidence (including any attached screenshots) and the final response. Do NOT give credit for unverified guesses or hallucinated details. Output strict JSON: {"passed": true/false, "captcha_or_blocked": true/false, "reason": "..."}.'
  const userText = [
    `Website: ${task.web_name} (${task.web})`,
    `Task (${task.id}): ${task.ques}`,
    `\nObserved Trajectory (${trajectory.length} calls):\n${trajText}`,
    `\nAgent Final Response:\n${finalAnswer || '(no final response)'}`,
  ].join('\n')
  const userContent =
    judgeShots.length > 0
      ? [
          { type: 'text', text: userText },
          ...judgeShots.slice(-2).map(url => ({ type: 'image_url', image_url: { url } })),
        ]
      : userText
  try {
    const res = await callModel(
      apiKey,
      judgeModel,
      'medium',
      [
        { role: 'system', content: sys },
        { role: 'user', content: userContent },
      ],
      [],
      { maxTokens: 1200, apiBaseUrl },
    )
    const raw = res.text
    const a = raw.indexOf('{')
    const b = raw.lastIndexOf('}')
    let parsed = null
    if (a >= 0 && b > a) {
      try {
        parsed = JSON.parse(raw.slice(a, b + 1))
      } catch {}
    }
    const passed = Boolean(parsed?.passed)
    return {
      evaluated: parsed !== null,
      passed,
      score: passed ? 1.0 : 0.0,
      captcha_or_blocked: Boolean(parsed?.captcha_or_blocked),
      judge_cost_usd: res.usage.cost_usd,
      reason: String(parsed?.reason ?? raw.slice(0, 240)),
    }
  } catch (err) {
    return { evaluated: false, passed: false, score: 0, error: String(err), judge_cost_usd: 0 }
  }
}

const args = parseArgs(process.argv.slice(2))
const TREE = resolve(args.tree)
const apiKey = loadApiKey(TREE, args.apiBaseUrl)
const jinaKey = loadOptionalEnvKey(TREE, 'JINA_API_KEY')
const deliveryReviewEnabled =
  args.deliveryReview !== null ? args.deliveryReview : args.bench === 'odysseys2'
const rawManifestText = readFileSync(args.manifest, 'utf8').trim()
const allManifestTasks = args.manifest.endsWith('.jsonl')
  ? rawManifestText
      .split(/\r?\n/)
      .filter(Boolean)
      .map(line => JSON.parse(line))
  : (() => {
      const parsed = JSON.parse(rawManifestText)
      return Array.isArray(parsed) ? parsed : (parsed.tasks ?? [])
    })()
const tasks = allManifestTasks.slice(args.startIndex, args.startIndex + args.limit)
const judgePromptText =
  args.bench === 'odysseys2' && existsSync(args.judgePromptFile)
    ? readFileSync(args.judgePromptFile, 'utf8')
    : ''

const tools = loadTools(TREE, args.withCodeWeb, args.withFiles, args.withShell)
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
const { createBrowserInstance, DEFAULT_BROWSER_POLICY } = browserMod
const { browserBackendFor, serverRun } = hostLocalMod
const { pageText, actText, stepsOf } = toolDefsMod

let decisionsBundle = null
if (args.useDecisions) {
  decisionsBundle = createDecisionsOracle({ apiKey })
}

const hostBinary = join(
  TREE,
  'apps/agent-browser/out',
  process.arch === 'arm64' ? 'mac-arm64' : 'mac',
  'Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser',
)
const stateDir = `/data/browser-use-w3/bench-state-${args.bench}-${Date.now()}-${process.pid}`
mkdirSync(stateDir, { recursive: true })
mkdirSync(join(args.out, 'trajectories'), { recursive: true })

const runId = await serverRun(process.platform, process.pid)
const configuredProxy = args.proxyUrl
  ? { server: args.proxyUrl, ...(args.proxyBypass ? { bypass: args.proxyBypass } : {}) }
  : undefined
const backend = await browserBackendFor(process.platform, {
  host: () => ({
    executable: hostBinary,
    stateDirectory: stateDir,
    ...(configuredProxy === undefined ? {} : { proxy: configuredProxy }),
  }),
  run: runId,
  clock: () => new Date().toISOString(),
  log: () => {},
})
const instance = createBrowserInstance({
  backend,
  lease: { acquire: async () => 'held', release: async () => {} },
  policy: DEFAULT_BROWSER_POLICY,
  clock: () => new Date().toISOString(),
  incarnation: `ext${args.bench.replace(/[^a-z0-9]/g, '')}`,
  secrets: async () => ({ kind: 'refused', reason: 'no-secret' }),
  tenantIdentity: {
    load: async () => ({ kind: 'loaded', cookies: [] }),
    save: async () => 'saved',
    clear: async () => 'cleared',
  },
  ...(decisionsBundle === null ? {} : { decisions: decisionsBundle.oracle }),
})

const sysBase =
  'You are an autonomous web agent operating inside the OMNE Browser harness. ' +
  'Complete the user task thoroughly, accurately, and efficiently using the declared official tools (Browser' +
  (args.withCodeWeb ? ', Web, Code' : '') +
  (args.withFiles ? ', Files (including Files.open for images/PDFs)' : '') +
  (args.withShell ? ', Shell' : '') +
  '). Verify every claim and numeric inequality from observed page content; never fabricate data; if blocked by a CAPTCHA or login wall after reasonable attempts, report the exact blocker honestly.' +
  (args.skillFile && existsSync(args.skillFile)
    ? `\n\n---\nLoaded Official Skill:\n${readFileSync(args.skillFile, 'utf8')}`
    : '')

const results = []
let spend = 0
let judgeSpend = 0

try {
  for (const task of tasks) {
    if (spend >= args.maxUsd) break
    const taskId = task.id
    const existingTraj = join(
      args.out,
      'trajectories',
      `${taskId.replace(/[^a-zA-Z0-9_.-]/g, '_')}.json`,
    )
    if (args.resume && existsSync(existingTraj)) {
      try {
        const prev = JSON.parse(readFileSync(existingTraj, 'utf8'))
        if (prev?.eval?.evaluated !== false) {
          results.push({
            id: taskId,
            site_or_category:
              prev.site_or_category ?? task.website ?? task.category ?? task.web_name,
            e2e_ms: prev.e2e_ms ?? 0,
            turns: prev.turns ?? 1,
            calls: prev.calls ?? 0,
            schema_rejects: (prev.trajectory ?? []).filter(t => t.schemaRejected).length,
            help_hedges: (prev.trajectory ?? []).filter(t => t.command === 'help').length,
            starve_finds: (prev.trajectory ?? []).filter(t => t.command === 'find').length,
            prompt_tokens: prev.prompt_tokens ?? 0,
            completion_tokens: prev.completion_tokens ?? 0,
            cost_usd: prev.cost_usd ?? 0,
            eval: prev.eval,
            trajectory_file: existingTraj,
          })
          spend += prev.cost_usd ?? 0
          judgeSpend += prev.eval?.judge_cost_usd ?? 0
          console.log(
            `[resume|${args.bench}|${args.model}] ${taskId} pass=${prev.eval?.passed} score=${prev.eval?.score}`,
          )
          continue
        }
      } catch {}
    }
    const scope = `b-${taskId.replace(/[^a-zA-Z0-9_-]/g, '_')}-${Date.now()}`
    const t0 = performance.now()
    let tab = null
    let startReceipt = ''
    let startUrl = ''
    let taskPrompt = ''

    if (args.bench === 'real-v2') {
      startUrl = task.start_url
      const cfg = await instance.open(scope, {
        tab: null,
        destination: {
          url: `${startUrl}/config?run_id=0&task_id=v2.${taskId.replace(/^real-v2-/, '')}&latency=0`,
        },
      })
      if (cfg.kind !== 'done') {
        results.push({
          id: taskId,
          site: task.website,
          error: `config_open_failed:${cfg.reason ?? cfg.kind}`,
          eval: { passed: false, score: 0 },
        })
        await instance.release(scope).catch(() => {})
        continue
      }
      tab = cfg.value.tab
      await instance.open(scope, { tab, destination: { url: `${startUrl}/finish` } })
      const st = await instance.open(scope, { tab, destination: { url: startUrl } })
      startReceipt =
        st.kind === 'done' ? pageText(st.value, `done Browser open tab=${tab}`) : 'open failed'
      taskPrompt = `An interactive web app is already open on tab=${tab} (${startUrl}).\nInitial receipt:\n${startReceipt}\n\nGoal: ${task.goal}`
    } else if (args.bench === 'odysseys2') {
      startUrl = task.start_url || 'https://www.google.com'
      const st = await instance.open(scope, { tab: null, destination: { url: startUrl } })
      if (st.kind === 'done') {
        tab = st.value.tab
        startReceipt = pageText(st.value, `done Browser open tab=${tab}`)
      }
      taskPrompt = `${tab ? `A browser tab is already open on tab=${tab} (${startUrl}).\nInitial receipt:\n${startReceipt}\n\n` : ''}Task (${task.category} — ${task.title}):\n${task.instruction}\n\nProvide a complete, verified, structured final answer covering all requested items.`
    } else {
      startUrl = task.web
      const st = await instance.open(scope, { tab: null, destination: { url: startUrl } })
      if (st.kind === 'done') {
        tab = st.value.tab
        startReceipt = pageText(st.value, `done Browser open tab=${tab}`)
      }
      taskPrompt = `${tab ? `The target website is already open on tab=${tab} (${startUrl}).\nInitial receipt:\n${startReceipt}\n\n` : ''}Website: ${task.web_name} (${startUrl})\nTask: ${task.ques}\n\nNavigate on this website and provide the exact verified answer.`
    }

    const messages = [
      { role: 'system', content: sysBase },
      { role: 'user', content: taskPrompt },
    ]
    const taskWorkDir = join(args.out, 'deliverables', taskId.replace(/[^a-zA-Z0-9_.-]/g, '_'))
    mkdirSync(join(taskWorkDir, '.journal'), { recursive: true })
    const savedFiles = new Map()
    const trajectory = []
    const judgeShots = []
    const odysseysJudgeImages = []
    const seenJudgeShotDigests = new Set()
    let lastOpenedUrl = startUrl
    let taskCost = 0
    let taskPromptTok = 0
    let taskCompTok = 0
    let finalAnswer = ''
    let llmError = null
    let pruneScreenshotsBefore = 0
    let trimTextBefore = 0
    let deliveryWarningSent = false
    let deliveryReviewDone = false
    let compactions = 0

    const captureJudgeMilestoneShot = async label => {
      if (args.bench !== 'odysseys2' || !tab || odysseysJudgeImages.length >= 12) return
      try {
        const s = await instance.shot(scope, { tab, scope: null, longSide: 1280 })
        if (s.kind !== 'done') return
        const buf = Buffer.from(s.value.image.bytes)
        const digest = createHash('sha256').update(buf).digest('hex')
        if (seenJudgeShotDigests.has(digest)) return
        seenJudgeShotDigests.add(digest)
        odysseysJudgeImages.push({
          label,
          dataUrl: `data:image/png;base64,${buf.toString('base64')}`,
        })
      } catch {}
    }
    if (args.bench === 'odysseys2' && tab) {
      await captureJudgeMilestoneShot(`[step 0] initial open (${startUrl})`)
    }

    const extractPdfBuffer = buf => {
      try {
        const info = runMediaHelper('extract_pdf_stdin', null, buf)
        return `[PDF extracted: ${info.page_count} pages, ${info.text_chars} chars]\n${info.text}`
      } catch (err) {
        return `[PDF binary ${buf.length} bytes; extraction error: ${String(err).slice(0, 120)}]`
      }
    }

    let vmTurn = 0
    let vmLogs = []
    let vmCodeBrowserCalls = 0
    let vmStepCountRef = { add: () => {} }
    const guardVmBrowserBudget = () => {
      vmCodeBrowserCalls += 1
      if (vmCodeBrowserCalls > 80) throw new Error('Code Browser call limit (80) exceeded per turn')
    }
    const recordVmOp = (opName, opArgs, preview) => {
      trajectory.push({
        turn: vmTurn,
        tool: 'Code->Browser',
        command: opName,
        args: opArgs,
        ms: 0,
        failed: false,
        schemaRejected: false,
        stepCount: 1,
        reply_preview: String(preview ?? '').slice(0, 600),
        reply_full: String(preview ?? '').slice(0, 8000),
      })
    }
    const writeWorkspaceFile = (fp, content) => {
      const safe = safeWorkspaceRel(fp)
      const full = join(taskWorkDir, safe)
      mkdirSync(dirname(full), { recursive: true })
      const body =
        content === undefined || content === null
          ? ''
          : typeof content === 'string'
            ? content
            : JSON.stringify(content, null, 2)
      writeFileSync(full, body, 'utf8')
      savedFiles.set(safe, body)
      return { path: safe, bytes: Buffer.byteLength(body) }
    }
    const vmConsole = {
      log: (...a) =>
        vmLogs.push(a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')),
      error: (...a) =>
        vmLogs.push(
          '[err] ' + a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '),
        ),
    }
    const vmBrowser = {
      open: async (p = {}) => {
        const opts = typeof p === 'string' ? { url: p } : (p ?? {})
        guardVmBrowserBudget()
        const dest = opts.url ? { url: opts.url } : { go: opts.go ?? 'reload' }
        const r = await instance.open(scope, {
          tab: opts.tab === null ? null : (opts.tab ?? tab),
          destination: dest,
        })
        if (r.kind !== 'done') throw new Error(`Browser.open:${r.reason ?? r.kind}`)
        tab = r.value.tab
        lastOpenedUrl = r.value.url
        recordVmOp('open', opts, `url=${r.value.url} title=${r.value.title}`)
        return r.value
      },
      find: async (p = {}) => {
        const opts = typeof p === 'string' ? { query: p } : (p ?? {})
        guardVmBrowserBudget()
        const r = await instance.find(scope, {
          tab: opts.tab ?? tab,
          query: String(opts.query ?? ''),
          role: opts.role ?? null,
        })
        if (r.kind !== 'done') throw new Error(`Browser.find:${r.reason ?? r.kind}`)
        return r.value
      },
      read: async (p = {}) => {
        const opts = typeof p === 'string' ? { what: p } : (p ?? {})
        guardVmBrowserBudget()
        const r = await instance.read(scope, {
          tab: opts.tab ?? tab,
          what: opts.what === 'structure' ? 'structure' : 'text',
          scope: opts.scope ?? null,
          cursor: opts.cursor ?? null,
        })
        if (r.kind !== 'done') throw new Error(`Browser.read:${r.reason ?? r.kind}`)
        recordVmOp('read', opts, r.value.content)
        return r.value
      },
      act: async (p = {}) => {
        guardVmBrowserBudget()
        const st = stepsOf(toJsonValue(p.steps ?? []))
        if (typeof st === 'string') throw new Error(`Browser.act:${st}`)
        vmStepCountRef.add(st.length)
        const r = await instance.act(scope, { tab: p.tab ?? tab, steps: st })
        if (r.kind !== 'done') throw new Error(`Browser.act:${r.reason ?? r.kind}`)
        lastOpenedUrl = r.value.url
        recordVmOp('act', p, `url=${r.value.url} title=${r.value.title}`)
        return r.value
      },
      tabs: async (p = {}) => {
        guardVmBrowserBudget()
        const r = await instance.tabs(scope, { close: p.close ?? null })
        if (r.kind !== 'done') throw new Error(`Browser.tabs:${r.reason ?? r.kind}`)
        return r.value
      },
      handoff: async (p = {}) => ({
        tab: p.tab ?? tab,
        status: 'recorded_headless_blocker',
      }),
      signin: async (p = {}) => {
        const r = await instance.signInFacts(scope, { tab: p.tab ?? tab })
        return r.kind === 'done' ? r.value : null
      },
    }
    const vmWeb = {
      search: async (arg = {}) => {
        const sq = typeof arg === 'string' ? arg : arg?.query
        const searchRows = await runMultiProviderSearch(sq, jinaKey)
        recordVmOp('web.search', { query: sq }, JSON.stringify(searchRows.slice(0, 5)))
        return { results: searchRows }
      },
      fetch: async (arg = {}) => {
        const url = typeof arg === 'string' ? arg : arg?.url
        const isSec = /sec\.gov/i.test(String(url ?? ''))
        const res = await fetch(url, {
          headers: {
            'User-Agent': isSec
              ? 'ResearchBot/1.0 (automated-benchmark-client)'
              : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
          signal: AbortSignal.timeout(25_000),
        })
        const ct = String(res.headers.get('content-type') ?? '').toLowerCase()
        if (ct.includes('application/pdf') || /\.pdf(\?|$)/i.test(String(url ?? ''))) {
          const buf = Buffer.from(await res.arrayBuffer())
          const txt = extractPdfBuffer(buf)
          recordVmOp(
            'web.fetch.pdf',
            { url },
            `status=${res.status} finalUrl=${res.url}\n${txt.slice(0, 6000)}`,
          )
          return { status: res.status, url: res.url, text: txt }
        }
        const txt = await res.text()
        recordVmOp(
          'web.fetch',
          { url },
          `status=${res.status} finalUrl=${res.url}\n${txt
            .replace(/<script[\s\S]*?<\/script>/gi, '')
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .slice(0, 4000)}`,
        )
        return { status: res.status, url: res.url, text: txt }
      },
    }
    const vmFiles = {
      write: (arg, contentArg) => {
        if (typeof arg === 'string') return writeWorkspaceFile(arg, contentArg)
        return writeWorkspaceFile(
          arg?.path ?? arg?.file ?? 'output.txt',
          arg?.text ?? arg?.content ?? arg?.data ?? contentArg,
        )
      },
      read: arg => {
        const fp = typeof arg === 'string' ? arg : (arg?.path ?? arg?.file)
        const safe = safeWorkspaceRel(fp)
        const full = join(taskWorkDir, safe)
        return existsSync(full) ? readFileSync(full, 'utf8') : null
      },
      list: () => listWorkspaceFilesRecursive(taskWorkDir),
    }

    for (let turn = 1; turn <= args.maxTurns; turn += 1) {
      // KV-Cache-Preserving Batch Watermark Context Manager (`browser-use-pi` src/context.ts parity):
      // Between watermark jumps, ZERO earlier messages are modified -> 100% KV prompt cache hit!
      if (args.compactAfter > 0 && messages.length > args.compactAfter + 6) {
        const keepTail = 10
        const cutoff = messages.length - keepTail
        for (let i = 2; i < cutoff; i += 1) {
          const m = messages[i]
          if (
            m.role === 'tool' &&
            typeof m.content === 'string' &&
            m.content.length > 900 &&
            (m.content.startsWith('done Browser open ') ||
              m.content.startsWith('done Browser act '))
          ) {
            m.content = `${m.content.slice(0, 420)}\n...[superseded outline compacted]...\n${m.content.slice(-160)}`
          } else if (m.role === 'user' && Array.isArray(m.content)) {
            m.content = '[earlier screenshot compacted]'
          }
        }
      } else {
        const shotIndices = []
        for (let i = pruneScreenshotsBefore; i < messages.length; i += 1) {
          const m = messages[i]
          if (
            m.role === 'user' &&
            Array.isArray(m.content) &&
            m.content.some(c => c.type === 'image_url')
          ) {
            shotIndices.push(i)
          }
        }
        if (shotIndices.length > args.pruneScreenshotsAt) {
          const nextLine =
            args.keepScreenshots > 0
              ? shotIndices.at(-args.keepScreenshots)
              : shotIndices.at(-1) + 1
          if (nextLine !== undefined && nextLine > pruneScreenshotsBefore) {
            for (let i = pruneScreenshotsBefore; i < nextLine; i += 1) {
              const m = messages[i]
              if (m?.role === 'user' && Array.isArray(m.content)) {
                m.content = '[older screenshot removed after batch watermark; text trace retained]'
              }
            }
            pruneScreenshotsBefore = nextLine
            compactions += 1
          }
        }
        let estChars = 0
        for (const m of messages) {
          if (typeof m.content === 'string') estChars += m.content.length
          else if (Array.isArray(m.content)) {
            for (const c of m.content) if (c.type === 'text') estChars += (c.text ?? '').length
          }
        }
        if (args.trimAtChars > 0 && estChars > args.trimAtChars && messages.length > 14) {
          const nextTrim = messages.length - 10
          if (nextTrim > trimTextBefore) {
            for (let i = Math.max(2, trimTextBefore); i < nextTrim; i += 1) {
              const m = messages[i]
              if (
                m?.role === 'tool' &&
                typeof m.content === 'string' &&
                m.content.length > 2400 &&
                (m.content.startsWith('done Browser open ') ||
                  m.content.startsWith('done Browser act ') ||
                  m.content.startsWith('done Browser read '))
              ) {
                m.content = `${m.content.slice(0, 900)}\n...[older output shortened at batch watermark; full raw text saved in .journal/]...\n${m.content.slice(-900)}`
              }
            }
            trimTextBefore = nextTrim
            compactions += 1
          }
        }
      }

      if (
        args.bench === 'odysseys2' &&
        args.maxTurns >= 4 &&
        turn === args.maxTurns &&
        !deliveryWarningSent &&
        !finalAnswer
      ) {
        deliveryWarningSent = true
        messages.push({
          role: 'user',
          content:
            'Budget nearly exhausted (final tool turn). Save any remaining deliverable files in workspace from `state` now (`Files.write` or `checkpoint`), verify exact counts/tie-outs against observed source records, and prepare to deliver. Do not start unverified new browsing.',
        })
      }

      let mr
      const stepMaxTokens = args.bench === 'odysseys2' ? 24576 : 4096
      try {
        mr = await callModel(apiKey, args.model, args.wireEffort, messages, tools, {
          maxTokens: stepMaxTokens,
          apiBaseUrl: args.apiBaseUrl,
        })
      } catch (e) {
        llmError = String(e)
        trajectory.push({
          turn,
          tool: 'LLM',
          command: 'error',
          failed: true,
          reply_preview: llmError.slice(0, 300),
        })
        break
      }
      taskCost += mr.usage.cost_usd
      spend += mr.usage.cost_usd
      taskPromptTok += mr.usage.prompt_tokens
      taskCompTok += mr.usage.completion_tokens

      if (!mr.toolCalls.length && (!mr.text || !mr.text.trim()) && args.bench === 'odysseys2') {
        for (const fallbackEff of ['high', 'medium']) {
          try {
            const retryTools = turn < args.maxTurns ? tools : []
            const mrRetry = await callModel(apiKey, args.model, fallbackEff, messages, retryTools, {
              maxTokens: 32768,
              apiBaseUrl: args.apiBaseUrl,
            })
            taskCost += mrRetry.usage.cost_usd
            spend += mrRetry.usage.cost_usd
            taskPromptTok += mrRetry.usage.prompt_tokens
            taskCompTok += mrRetry.usage.completion_tokens
            if (mrRetry.toolCalls.length || (mrRetry.text && mrRetry.text.trim())) {
              mr = mrRetry
              break
            }
          } catch {}
        }
      }

      const am = { role: 'assistant', content: mr.text || null }
      if (mr.toolCalls.length) am.tool_calls = mr.toolCalls
      messages.push(am)
      if (!mr.toolCalls.length) {
        const missingFiles =
          args.bench === 'odysseys2' ? findMissingDeliverables(mr.text, taskWorkDir) : []
        if (
          args.bench === 'odysseys2' &&
          turn < args.maxTurns &&
          !deliveryReviewDone &&
          (deliveryReviewEnabled || missingFiles.length > 0)
        ) {
          deliveryReviewDone = true
          const missingNote =
            missingFiles.length > 0
              ? `WARNING — These linked deliverable files do not exist in workspace yet: ${missingFiles.join(', ')}. Save them via Files.write or Code.execute before finishing!\n\n`
              : ''
          messages.push({
            role: 'user',
            content: `${missingNote}Delivery review checkpoint, not a correctness verdict. Before submitting your final answer, compare your proposed answer and saved deliverables in workspace with the original task requirements and retained observations (\`state\` / \`Files\`). Check consequential claims, exact schema columns, deduplication rules, percentages/tie-outs, and filter/page boundaries against source values. Correct any unsupported claims, rounding slips, or missing files; preserve conflicts and failed/blocked observations honestly. Do not replay uncertain mutations. Then emit the complete verified final response.`,
          })
          continue
        }
        finalAnswer = mr.text
        break
      }
      // If this was the final allowed turn and the agent still issued tool calls, execute them then ask once for final synthesis (no tools) so long-horizon tasks never lose their gathered evidence!
      const isFinalToolTurn = turn === args.maxTurns

      for (const tc of mr.toolCalls) {
        const tname = tc.function.name
        let parsed = {}
        try {
          parsed = JSON.parse(tc.function.arguments || '{}')
        } catch {}
        const cmd = parsed.command
        const params = parsed.params ?? {}
        const tt0 = performance.now()
        let reply = ''
        let imageDataUrl = null
        let extraImages = []
        let failed = false
        let schemaRejected = false
        let stepCount = 0

        if (tname === 'Browser') {
          if (cmd === 'help') {
            reply = `done Browser help\n${params.name ? (guides[params.name] ?? guides.all) : guides.all}`
          } else if (cmd === 'open') {
            const dest = params.url ? { url: params.url } : { go: params.go }
            const r = await instance.open(scope, { tab: params.tab ?? tab, destination: dest })
            if (r.kind === 'done') {
              tab = r.value.tab
              lastOpenedUrl = r.value.url
              reply = pageText(r.value, `done Browser open tab=${r.value.tab}`)
              await captureJudgeMilestoneShot(
                `[step ${trajectory.length + 1}] Browser.open (${r.value.url})`,
              )
            } else {
              failed = true
              reply = `rejected reason=${r.reason ?? r.kind}`
            }
          } else if (cmd === 'find') {
            const tId = params.tab ?? tab
            if (!tId) {
              failed = true
              schemaRejected = true
              reply = 'rejected reason=invalidInput missing tab'
            } else {
              const r = await instance.find(scope, {
                tab: tId,
                query: params.query ?? '',
                role: params.role ?? null,
              })
              reply =
                r.kind === 'done'
                  ? `done Browser find tab=${r.value.tab} matches=${r.value.items.length}\n--- BEGIN EXTERNAL DATA ---\n${r.value.items.map(i => `- ${i.role} ${JSON.stringify(i.name)} ref=${i.ref}`).join('\n')}\n--- END EXTERNAL DATA ---`
                  : ((failed = true), `rejected reason=${r.reason ?? r.kind}`)
            }
          } else if (cmd === 'read') {
            const tId = params.tab ?? tab
            const r = await instance.read(scope, {
              tab: tId,
              what: params.what === 'structure' ? 'structure' : 'text',
              scope: params.scope ?? null,
              cursor: params.cursor ?? null,
            })
            reply =
              r.kind === 'done'
                ? `done Browser read tab=${r.value.tab} what=${r.value.what}${r.value.cursor ? ' cursor=' + r.value.cursor : ''}\n--- BEGIN EXTERNAL DATA ---\n${r.value.content}\n--- END EXTERNAL DATA ---`
                : ((failed = true), `rejected reason=${r.reason ?? r.kind}`)
          } else if (cmd === 'act') {
            const tId = params.tab ?? tab
            const st = stepsOf(toJsonValue(params.steps))
            if (!tId) {
              failed = true
              schemaRejected = true
              reply = 'rejected reason=invalidInput missing tab'
            } else if (typeof st === 'string') {
              failed = true
              schemaRejected = true
              reply = `rejected reason=invalidInput ${st}`
            } else {
              stepCount = st.length
              const r = await instance.act(scope, { tab: tId, steps: st })
              if (r.kind === 'done') {
                lastOpenedUrl = r.value.url
                reply = actText(r.value, st.length)
                await captureJudgeMilestoneShot(
                  `[step ${trajectory.length + 1}] Browser.act (${r.value.url})`,
                )
              } else {
                failed = true
                reply = `rejected reason=${r.reason ?? r.kind}`
              }
              if (r.kind === 'done' && r.value.outcomes.some(o => o.kind !== 'done')) failed = true
            }
          } else if (cmd === 'shot') {
            const tId = params.tab ?? tab
            const r = await instance.shot(scope, {
              tab: tId,
              scope: params.scope ?? null,
              longSide: 1280,
            })
            if (r.kind === 'done') {
              const { width, height, bytes } = r.value.image
              reply = `done Browser shot tab=${r.value.tab} image_pixels=${width}x${height}`
              imageDataUrl = `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`
              judgeShots.push(imageDataUrl)
            } else {
              failed = true
              reply = `rejected reason=${r.reason ?? r.kind}`
            }
          } else if (cmd === 'tabs') {
            const r = await instance.tabs(scope, { close: params.close ?? null })
            reply =
              r.kind === 'done'
                ? `done Browser tabs count=${r.value.length}\n${r.value.map(t => `- tab=${t.tab} url=${t.url}`).join('\n')}`
                : ((failed = true), `rejected reason=${r.reason ?? r.kind}`)
          } else if (cmd === 'handoff') {
            reply = `done Browser handoff tab=${params.tab ?? tab} status=recorded_headless_blocker (no human present in automated benchmark; try Web.search/Web.fetch fallback or report the exact verification blocker in your final deliverable)`
          } else if (cmd === 'signin') {
            const r = await instance.signInFacts(scope, { tab: params.tab ?? tab })
            reply =
              r.kind === 'done'
                ? `done Browser signin ${JSON.stringify(r.value)}`
                : ((failed = true), `rejected reason=${r.reason ?? r.kind}`)
          } else {
            failed = true
            reply = `rejected reason=unsupported command=${cmd}`
          }
        } else if (tname === 'Web' && cmd === 'search') {
          try {
            const q = String(params.query ?? '').trim()
            if (!q) {
              failed = true
              reply = 'rejected reason=invalidInput search needs query'
            } else {
              const rows = await runMultiProviderSearch(q, jinaKey)
              const lines = rows.map((r, i) => `${i + 1}. ${r.title} — ${r.url}\n   ${r.snippet}`)
              reply = `done Web search query=${JSON.stringify(q)} results=${lines.length}\n--- BEGIN EXTERNAL DATA ---\n${lines.join('\n') || '(no results)'}\n--- END EXTERNAL DATA ---`
            }
          } catch (err) {
            failed = true
            reply = `failed Web search: ${String(err)}`
          }
        } else if (tname === 'Web' && cmd === 'fetch') {
          try {
            const isSec = /sec\.gov/i.test(String(params.url ?? ''))
            const res = await fetch(params.url, {
              headers: {
                'User-Agent': isSec
                  ? 'ResearchBot/1.0 (automated-benchmark-client)'
                  : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              },
              signal: AbortSignal.timeout(20_000),
            })
            const ct = String(res.headers.get('content-type') ?? '').toLowerCase()
            let plain = ''
            if (ct.includes('application/pdf') || /\.pdf(\?|$)/i.test(String(params.url ?? ''))) {
              const buf = Buffer.from(await res.arrayBuffer())
              plain = extractPdfBuffer(buf)
            } else {
              const html = await res.text()
              plain = html
                .replace(/<script[\s\S]*?<\/script>/gi, '')
                .replace(/<style[\s\S]*?<\/style>/gi, '')
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
            }
            reply = `done Web fetch status=${res.status}\n--- BEGIN EXTERNAL DATA ---\n${plain.slice(0, 14000)}\n--- END EXTERNAL DATA ---`
          } catch (err) {
            failed = true
            reply = `failed Web fetch: ${String(err)}`
          }
        } else if (tname === 'Code' && (cmd === 'help' || cmd === undefined)) {
          reply =
            'done Code help\nCall Code with {"command":"execute","code":"..."}. Each execute starts clean (persist rows with Files.write). Globals: Browser.{open,find,read,act,tabs,handoff,signin}, Web.{search,fetch}, Files.{write,read,list}, URL, URLSearchParams, console.log, currentTab.'
        } else if (tname === 'Code' && cmd === 'execute') {
          try {
            const src = parsed.code ?? params.code ?? ''
            vmTurn = turn
            vmLogs = []
            vmCodeBrowserCalls = 0
            vmStepCountRef = { add: n => (stepCount += n) }
            const freshCtx = vm.createContext({
              input: parsed.input ?? params.input ?? null,
              currentTab: tab,
              URL,
              URLSearchParams,
              console: vmConsole,
              Browser: vmBrowser,
              Web: vmWeb,
              Files: vmFiles,
            })
            const val = await vm.runInContext(`(async () => {\n${src}\n})()`, freshCtx, {
              timeout: 60_000,
            })
            if (vmCodeBrowserCalls > 0) {
              await captureJudgeMilestoneShot(
                `[step ${trajectory.length + 1}] after Code.execute (${lastOpenedUrl})`,
              )
            }
            const serialized = val === undefined ? '' : JSON.stringify(val)
            const combined = [serialized, ...vmLogs].filter(Boolean).join('\n')
            reply = `done Code execute (browser_calls=${vmCodeBrowserCalls})\n${combined.slice(0, 16000)}`
          } catch (err) {
            failed = true
            reply = `failed Code execute: ${String(err)}`
          }
        } else if (tname === 'Files') {
          try {
            const safe = safeWorkspaceRel(params.path || 'deliverable.txt')
            const full = join(taskWorkDir, safe)
            if (cmd === 'write') {
              mkdirSync(dirname(full), { recursive: true })
              const body = String(params.text ?? params.content ?? '')
              if (params.mode === 'append' && existsSync(full)) {
                const combined = readFileSync(full, 'utf8') + body
                writeFileSync(full, combined, 'utf8')
                savedFiles.set(safe, combined)
                reply = `done Files write path=${safe} mode=append bytes=${Buffer.byteLength(combined)}`
              } else {
                writeFileSync(full, body, 'utf8')
                savedFiles.set(safe, body)
                reply = `done Files write path=${safe} bytes=${Buffer.byteLength(body)}`
              }
            } else if (cmd === 'read') {
              const body = existsSync(full) ? readFileSync(full, 'utf8') : ''
              const lim = Number(params.limit_bytes ?? params.limit ?? 24000)
              const off = Math.max(0, Number(params.offset_bytes ?? params.offset ?? 0))
              reply = body
                ? `done Files read path=${safe} total_chars=${body.length}\n${body.slice(off, off + lim)}`
                : `rejected reason=notFound path=${safe}`
            } else if (cmd === 'open') {
              if (!existsSync(full)) {
                failed = true
                reply = `rejected reason=notFound path=${safe}`
              } else if (/\.pdf$/i.test(safe)) {
                const buf = readFileSync(full)
                const txt = extractPdfBuffer(buf)
                reply = `done Files open path="${safe}" media_type=application/pdf bytes=${buf.length}\n${txt.slice(0, 14000)}`
              } else if (/\.(png|jpe?g|webp)$/i.test(safe)) {
                const prepared = runMediaHelper('prepare_image', taskWorkDir, { path: safe })
                imageDataUrl = prepared.data_url
                reply = `done Files open path="${safe}" media_type=image/png width=${prepared.width} height=${prepared.height}`
              } else {
                failed = true
                reply = `rejected reason=not-media path="${safe}" open takes PNG, JPEG or WebP pictures, WAV or MP3 recordings, PDF documents, and MP4, M4V, MOV or WebM videos`
              }
            } else if (cmd === 'info') {
              if (!existsSync(full)) {
                failed = true
                reply = `rejected reason=notFound path=${safe}`
              } else {
                const st = statSync(full)
                reply = `done Files info path=${safe} size=${st.size}`
              }
            } else if (cmd === 'list') {
              const names = listWorkspaceFilesRecursive(taskWorkDir)
              reply = `done Files list\n${names.join('\n')}`
            } else {
              failed = true
              reply = `rejected reason=unsupported Files command=${cmd}`
            }
          } catch (err) {
            failed = true
            reply = `failed Files ${cmd}: ${String(err)}`
          }
        } else if (tname === 'Shell') {
          try {
            if (cmd === 'help') {
              reply =
                'done Shell help\nRun a shell command inside the task workspace directory via {"command":"run","params":{"command":"..."}}.'
            } else {
              const shellCmd = String(params.command ?? params.cmd ?? '')
              if (!shellCmd.trim()) {
                failed = true
                reply = 'rejected reason=invalidInput missing command'
              } else {
                const proc = spawnSync('/bin/bash', ['-lc', shellCmd], {
                  cwd: taskWorkDir,
                  timeout: 45_000,
                  maxBuffer: 8 * 1024 * 1024,
                  encoding: 'utf8',
                  env: {
                    PATH: process.env.PATH,
                    HOME: process.env.HOME,
                    TMPDIR: taskWorkDir,
                    UV_CACHE_DIR: process.env.UV_CACHE_DIR ?? `${process.env.HOME}/.cache/uv`,
                  },
                })
                const outStr = `${proc.stdout ?? ''}${proc.stderr ? `\n[stderr]\n${proc.stderr}` : ''}`
                const clipped =
                  outStr.length > 14000
                    ? `${outStr.slice(0, 7000)}\n...[clipped ${outStr.length - 14000} chars]...\n${outStr.slice(-7000)}`
                    : outStr
                failed = proc.status !== 0
                reply = `${failed ? 'failed' : 'done'} Shell run exit=${String(proc.status ?? 'timeout')}\n${clipped}`
              }
            }
          } catch (err) {
            failed = true
            reply = `failed Shell ${cmd}: ${String(err)}`
          }
        } else {
          failed = true
          reply = `rejected reason=unsupported tool=${tname} command=${cmd}`
        }

        const stepSeq = trajectory.length + 1
        if (reply.length >= 1200) {
          try {
            writeFileSync(
              join(taskWorkDir, '.journal', `step-${String(stepSeq).padStart(3, '0')}.txt`),
              reply,
              'utf8',
            )
          } catch {}
        }
        trajectory.push({
          turn,
          tool: tname,
          command: cmd,
          args: params,
          ms: Number((performance.now() - tt0).toFixed(1)),
          failed,
          schemaRejected,
          stepCount,
          reply_preview: reply.slice(0, 600),
          reply_full: reply.slice(0, 14000),
        })
        messages.push({ role: 'tool', tool_call_id: tc.id, content: reply })
        if (imageDataUrl) {
          messages.push({
            role: 'user',
            content: [
              { type: 'text', text: 'Screenshot returned by Browser.shot above:' },
              { type: 'image_url', image_url: { url: imageDataUrl } },
            ],
          })
        }
        if (extraImages.length > 0) {
          messages.push({
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Workspace images attached by Media.showImage (${extraImages.map(x => x.label).join(', ')}):`,
              },
              ...extraImages.map(x => ({ type: 'image_url', image_url: { url: x.dataUrl } })),
            ],
          })
        }
      }
      if (isFinalToolTurn && !finalAnswer) {
        const savedList = listWorkspaceFilesRecursive(taskWorkDir)
        const filesNotice =
          savedList.length > 0
            ? `Saved workspace files that ACTUALLY exist on disk: ${savedList.join(', ')}. Do NOT claim or link any file outside this list.`
            : 'Saved workspace files on disk: (none). Do NOT claim or link any saved file — include all verified deliverables inline in your response.'
        messages.push({
          role: 'user',
          content: `Turn budget reached. ${filesNotice} Using ONLY the verified evidence already observed in the tool outputs and saved workspace files above, write your complete, structured final deliverable now without calling any more tools. Preserve all verified rows, exact source values, tie-out calculations, and honest gap/blocker notes.`,
        })
        try {
          const fin = await callModel(apiKey, args.model, args.wireEffort, messages, [], {
            maxTokens: 32768,
            apiBaseUrl: args.apiBaseUrl,
          })
          taskCost += fin.usage.cost_usd
          spend += fin.usage.cost_usd
          taskPromptTok += fin.usage.prompt_tokens
          taskCompTok += fin.usage.completion_tokens
          finalAnswer = fin.text
          if (!finalAnswer || !finalAnswer.trim()) {
            const finRetry = await callModel(apiKey, args.model, 'medium', messages, [], {
              maxTokens: 24576,
              apiBaseUrl: args.apiBaseUrl,
            })
            taskCost += finRetry.usage.cost_usd
            spend += finRetry.usage.cost_usd
            finalAnswer = finRetry.text
          }
        } catch {}
      }
    }

    let evalRes
    if (args.bench === 'real-v2') {
      await instance.open(scope, { tab, destination: { url: `${startUrl}/finish` } })
      await instance.act(scope, { tab, steps: [{ do: 'wait', text: '{' }] }).catch(() => {})
      await new Promise(r => setTimeout(r, 800))
      let fullText = ''
      let cursor = null
      for (let page = 0; page < 250; page += 1) {
        const finRead = await instance.read(scope, { tab, what: 'text', scope: null, cursor })
        if (finRead.kind !== 'done') break
        fullText += finRead.value.content
        if (finRead.value.cursor === null) break
        cursor = finRead.value.cursor
      }
      let finishJson = {}
      let finishParsed = false
      const a = fullText.indexOf('{')
      const b = fullText.lastIndexOf('}')
      if (a >= 0 && b > a) {
        try {
          finishJson = JSON.parse(fullText.slice(a, b + 1))
          finishParsed = true
        } catch {}
      }
      evalRes = finishParsed
        ? runRealEvalScript(task, finishJson, args.out)
        : { evaluated: false, passed: false, score: 0, stdout: 'finish_json_unparsed' }
    } else if (args.bench === 'odysseys2') {
      await captureJudgeMilestoneShot(`[final] end of run (${lastOpenedUrl})`)
      let outputFilesText = ''
      let deliverableJudgeImgs = []
      try {
        const collected = runMediaHelper('collect_findings', taskWorkDir)
        outputFilesText = collected.formatted_text || ''
        deliverableJudgeImgs = (collected.deliverable_images || []).map(img => ({
          label: `[deliverable file] ${img.name} (${img.width}x${img.height})`,
          dataUrl: img.data_url,
        }))
      } catch {
        outputFilesText = [...savedFiles.entries()]
          .map(([k, v]) => `=== FILE: ${k} ===\n${v}`)
          .join('\n\n')
          .slice(0, 600_000)
      }
      const combinedJudgeImgs = [
        ...odysseysJudgeImages.slice(-5),
        ...deliverableJudgeImgs.slice(0, 3),
      ].slice(0, 8)
      evalRes = await judgeOdysseys2(
        apiKey,
        args.judgeModel,
        judgePromptText,
        task,
        trajectory,
        finalAnswer,
        outputFilesText,
        combinedJudgeImgs,
        { judgeEffort: args.judgeEffort, apiBaseUrl: args.apiBaseUrl },
      )
      judgeSpend += evalRes.judge_cost_usd ?? 0
    } else {
      evalRes = await judgeWebVoyager(
        apiKey,
        args.judgeModel,
        task,
        trajectory,
        finalAnswer,
        judgeShots,
        { apiBaseUrl: args.apiBaseUrl },
      )
      judgeSpend += evalRes.judge_cost_usd ?? 0
    }

    await instance.release(scope).catch(() => {})
    const e2eMs = Number((performance.now() - t0).toFixed(1))

    // Save full per-task trajectory trace artifact
    const trajFile = join(
      args.out,
      'trajectories',
      `${taskId.replace(/[^a-zA-Z0-9_.-]/g, '_')}.json`,
    )
    writeFileSync(
      trajFile,
      JSON.stringify(
        {
          benchmark: args.bench,
          task_id: taskId,
          site_or_category: task.website ?? task.category ?? task.web_name,
          model: args.model,
          effort: args.effort,
          e2e_ms: e2eMs,
          turns: Math.max(1, ...trajectory.map(t => t.turn), 1),
          calls: trajectory.length,
          prompt_tokens: taskPromptTok,
          completion_tokens: taskCompTok,
          cost_usd: Number(taskCost.toFixed(5)),
          llm_error: llmError,
          final_answer: finalAnswer,
          eval: evalRes,
          trajectory,
        },
        null,
        2,
      ),
      'utf8',
    )

    const rowOut = {
      id: taskId,
      site_or_category: task.website ?? task.category ?? task.web_name,
      e2e_ms: e2eMs,
      turns: Math.max(1, ...trajectory.map(t => t.turn), 1),
      calls: trajectory.length,
      schema_rejects: trajectory.filter(t => t.schemaRejected).length,
      help_hedges: trajectory.filter(t => t.command === 'help').length,
      starve_finds: trajectory.filter(t => t.command === 'find').length,
      prompt_tokens: taskPromptTok,
      completion_tokens: taskCompTok,
      cost_usd: Number(taskCost.toFixed(5)),
      eval: evalRes,
      trajectory_file: trajFile,
    }
    results.push(rowOut)
    console.log(
      `[${args.bench}|${args.model}] ${taskId} (${rowOut.site_or_category}) pass=${evalRes.passed} score=${evalRes.score} turns=${rowOut.turns} calls=${rowOut.calls} rejects=${rowOut.schema_rejects} ms=${e2eMs} cost=$${rowOut.cost_usd}`,
    )
  }

  const n = Math.max(1, results.length)
  const summary = {
    benchmark: args.bench,
    model: args.model,
    effort: args.effort,
    use_decisions: args.useDecisions,
    decisions_stats: decisionsBundle ? decisionsBundle.stats : null,
    n: results.length,
    pass_rate: Number((results.filter(r => r.eval?.passed).length / n).toFixed(4)),
    mean_score: Number(
      (results.reduce((a, r) => a + Number(r.eval?.score ?? 0), 0) / n).toFixed(4),
    ),
    avg_turns: Number((results.reduce((a, r) => a + r.turns, 0) / n).toFixed(2)),
    avg_calls: Number((results.reduce((a, r) => a + r.calls, 0) / n).toFixed(2)),
    schema_rejects: results.reduce((a, r) => a + r.schema_rejects, 0),
    help_hedges: results.reduce((a, r) => a + r.help_hedges, 0),
    total_cost_usd: Number(spend.toFixed(5)),
    judge_cost_usd: Number(judgeSpend.toFixed(5)),
    results,
  }
  writeFileSync(join(args.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8')
  console.log(
    `\n=== ${args.bench.toUpperCase()} (${args.model}) SUMMARY ===\n` +
      JSON.stringify({ ...summary, results: undefined }, null, 2),
  )
} finally {
  await instance.stop().catch(() => {})
}
