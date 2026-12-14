#!/usr/bin/env node
// Packs the gated dataset, diagnostic pairs, label votes/decisions, audio files, sources.json, manifest.json and the
// Hugging Face Dataset Card (README.md) into `<benchmarksRepo>/live-delegation/`. Normalises every JSON row so
// PyArrow / `datasets.load_dataset` (`protocol/tools/load_check.py`) loads every subset and split cleanly offline.
// Usage: node pack.mjs --scripts <scripts.jsonl> --diagnostic <diagnostic.jsonl> --votes <votes.jsonl>
//                      --decisions <decisions.jsonl> --gate-report <gate-report.json> --sources <sources.json>
//                      --audio <audioDir> --out <benchmarksRepo/live-delegation>
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'

const sha = buf => createHash('sha256').update(buf).digest('hex')
const readLines = file =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(l => JSON.parse(l))
    : []

/** Uniform schema for PyArrow JSON loading across tuning, holdout and diagnostic splits. */
function normalizeScript(s) {
  return {
    id: String(s.id),
    family: String(s.family),
    split: String(s.split),
    lang: String(s.lang),
    shape: String(s.shape),
    world: {
      definition: String(s.world.definition),
      k: String(s.world.k),
      shared: (s.world.shared ?? []).map(String),
    },
    turns: s.turns.map(t => ({
      id: String(t.id),
      role: String(t.role),
      text: String(t.text),
      label: {
        tag: String(t.label.tag),
        sub: t.label.sub ? String(t.label.sub) : null,
        rule: String(t.label.rule),
        rVersion: Number(t.label.rVersion),
        by: String(t.label.by ?? 'unanimous'),
        votes: (t.label.votes ?? []).map(v => (v == null ? '' : String(v))),
        intended: String(t.label.intended ?? t.label.rule),
      },
      origin: {
        how: String(t.origin.how),
        src: t.origin.src ? String(t.origin.src) : null,
        srcId: t.origin.srcId ? String(t.origin.srcId) : null,
        of: t.origin.of ? String(t.origin.of) : null,
      },
      natural: (t.natural ?? [5, 5]).map(Number),
      audio: String(t.audio),
      speechEndMs: Number(t.speechEndMs),
      voice: String(t.voice),
      noisy: Boolean(t.noisy),
      synthetic: Boolean(t.synthetic),
      misheard: Boolean(t.misheard),
      heardErrorRate: t.heardErrorRate == null ? 0 : Number(t.heardErrorRate),
      worker: t.worker
        ? {
            result: String(t.worker.result),
            delayMs: Number(t.worker.delayMs ?? 4000),
            busy: Boolean(t.worker.busy),
          }
        : null,
    })),
    events: (s.events ?? []).map(e => ({
      id: String(e.id),
      turn: Number(e.turn),
      source: String(e.source),
      use: String(e.use ?? 'context'),
      contentClass: String(e.contentClass),
      key: String(e.key ?? e.contentClass),
      offsetMs: Number(e.offsetMs),
      content: String(e.content),
    })),
    generator: String(s.generator),
  }
}

function writeGzJsonl(outDir, rel, rows, manifest) {
  const text = rows.map(r => JSON.stringify(r)).join('\n') + (rows.length > 0 ? '\n' : '')
  const gz = gzipSync(Buffer.from(text, 'utf8'), { level: 9 })
  const dest = join(outDir, rel)
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, gz)
  manifest[rel] = { sha256: sha(gz), bytes: gz.length, lines: rows.length }
}

function cardMarkdown(report, diagCount, voteCount, decisionCount) {
  const t = report.coverage.tuning
  const h = report.coverage.holdout
  return `---
pretty_name: live 委托测评集
language:
- zh
- en
- fr
- ru
- ar
- ja
- ko
- yue
- ms
size_categories:
- 1K<n<10K
tags:
- audio
- text
- live-call
- delegation
- multilingual
configs:
- config_name: scripts
  data_files:
  - split: tuning
    path: scripts/tuning.jsonl.gz
  - split: holdout
    path: scripts/holdout.jsonl.gz
- config_name: diagnostic
  data_files:
  - split: diagnostic
    path: scripts/diagnostic.jsonl.gz
- config_name: votes
  data_files:
  - split: tuning
    path: labels/votes.jsonl.gz
---

# live 委托：数据说明书

本目录存 \`live-delegation\` 课题的第一版测评集：十语种多轮电话剧本、三模型独立标注与裁决记录、24 kHz 单声道 FLAC 语音（含合成语音与 MInDS-14 真人电话录音配对诊断片）、公开来源版本与哈希记录（\`sources.json\`）以及逐文件校验清单（\`manifest.json\`）。卡头的 \`configs\` 是切片归属的唯一出处（\`en-SG\` 新加坡口音英语归在 \`en\` 语言码下，剧本 \`lang\` 字段区分 \`en\` 与 \`en-SG\`）。

## 切片总览

| 子集 / 切片 | 剧本数 | 家族数 | 总轮数 | 带写入事件的剧本 | 最小对立对（孪生剧本） | 噪声轮数 | 留出查看次数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| \`scripts / tuning\` | ${t.scripts} | ${t.families} | ${t.turns} | ${t.withWrite} | ${t.twins} | ${t.noisyTurns} | — |
| \`scripts / holdout\` | ${h.scripts} | ${h.families} | ${h.turns} | ${h.withWrite} | ${h.twins} | ${h.noisyTurns} | 0 / 5 |
| \`diagnostic / diagnostic\` | ${diagCount} | ${diagCount / 2} | ${diagCount} | 0 | ${diagCount / 2}（真人 vs 合成同句配对） | 0 | 诊断片 |

标注投票记录 \`labels/votes.jsonl.gz\` 共 ${voteCount} 轮（三模型独立投票：\`anthropic/claude-opus-5.5\`、\`openai/gpt-6.2-sol\`、\`google/gemini-4-neon\`），人工/仲裁记录 \`labels/decisions.json\` 共 ${decisionCount} 条。标签一级 Fleiss κ = ${report.labels.kappa.tag.toFixed(3)}，规则一级 κ = ${report.labels.kappa.rule.toFixed(3)}；口语自然度均分 = ${report.naturalness.mean.toFixed(2)} / 5.00。

## 语言与规则覆盖（调优集 \`tuning\`）

- **按语言轮数**：${Object.entries(t.byLanguage)
    .map(([k, v]) => `\`${k}\`: ${v}`)
    .join('，')}。
- **按标签轮数**：${Object.entries(t.byTag)
    .map(([k, v]) => `\`${k}\`: ${v}`)
    .join('，')}。
- **按规则轮数（R-01 至 R-15）**：${Object.entries(t.byRule)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `\`${k}\`: ${v}`)
    .join('，')}。
- **最小对立对覆盖的规则（${report.rulesWithAMinimalPair.length} / 15）**：${report.rulesWithAMinimalPair.map(r => `\`${r}\``).join('、')}。

## 生成、筛选与切分办法

1. **家族隔离与语言均衡（BIBD）**：以固定种子 \`20261214\` 按 15 条标注细则分层构造家族（调优 135 个家族、留出 45 个家族，零家族重叠）；十种语言按平衡不完全区组设计 \`(10, 30, 9, 3, 2)\` 分配，每对语言在同一家族内容上恰好相遇两次。
2. **公开来源筛选与原样取用**：MASSIVE 1.1（CC BY 4.0）候选先经两家筛选模型核验英文与目标语本地化的口语自然度与同义性后逐字取用；ScreenQA、OSWorld、BFCL irrelevance、AmbigQA 按哈希奇偶切半隔离调优与留出种子；MInDS-14（CC BY 4.0）提供五语种 8 kHz 真实电话语音。
3. **三家异族标注与自检配音**：生成模型（\`kimi-k3.1-pro\`、\`qwen4-max\`）与三家标注模型、两家观测评判模型分属不同模型家族。每段合成音频（\`gpt-4o-mini-tts-2025-12-15\`）当场经 \`gpt-4o-transcribe\` 听写核验，超 15% 词错率自动换音色重录（最多三次，保留最优），仍超线的如实标 \`misheard: true\` 留在分母内。

## 已知偏差与局限

1. \`yue\`（粤语）与 \`en-SG\`（新加坡口音英语）无公开免登录请求语料，由生成模型自普通话与英语按地道口语改写，未经母语者人工审校。
2. 主集（\`tuning\`、\`holdout\`）语音为多音色合成语音（三成加背景噪声）；真人语音对比由 \`diagnostic\` 子集的 ${diagCount / 2} 对 MInDS-14 真实电话录音与同文本合成语音单独量化。
3. 标注分歧轮由主代理按细则 R 第 2 版书面裁决并留档于 \`labels/decisions.json\`，可供复核抽检。

## 离线加载自检

\`\`\`sh
uv run --no-project --with datasets==5.2.0 python -I <omne-harness-lite>/.meta_harness/optimization/protocol/tools/load_check.py .
\`\`\`
`
}

function main() {
  const { values } = parseArgs({
    options: {
      scripts: { type: 'string' },
      diagnostic: { type: 'string' },
      votes: { type: 'string' },
      decisions: { type: 'string' },
      'gate-report': { type: 'string' },
      hear: { type: 'string' },
      audit: { type: 'string' },
      sources: { type: 'string' },
      audio: { type: 'string' },
      out: { type: 'string' },
    },
  })
  for (const need of [
    'scripts',
    'diagnostic',
    'votes',
    'decisions',
    'gate-report',
    'sources',
    'audio',
    'out',
  ]) {
    if (!values[need]) throw new Error(`--${need} is required`)
  }
  mkdirSync(values.out, { recursive: true })
  const allScripts = readLines(values.scripts).map(normalizeScript)
  const tuning = allScripts.filter(s => s.split === 'tuning')
  const holdout = allScripts.filter(s => s.split === 'holdout')
  const diagnostic = readLines(values.diagnostic).map(normalizeScript)
  const votes = readLines(values.votes).map(v => ({
    turn: String(v.turn),
    script: String(v.script),
    rVersion: Number(v.rVersion),
    votes: v.votes.map(x => ({
      model: String(x.model),
      rule: x.rule ? String(x.rule) : '',
      reason: x.reason ? String(x.reason) : '',
    })),
  }))
  const decisions = readLines(values.decisions)
  const report = JSON.parse(readFileSync(values['gate-report'], 'utf8'))

  const files = {}
  writeGzJsonl(values.out, 'scripts/tuning.jsonl.gz', tuning, files)
  writeGzJsonl(values.out, 'scripts/holdout.jsonl.gz', holdout, files)
  writeGzJsonl(values.out, 'scripts/diagnostic.jsonl.gz', diagnostic, files)
  writeGzJsonl(values.out, 'labels/votes.jsonl.gz', votes, files)

  const writeJson = (rel, obj) => {
    const buf = Buffer.from(JSON.stringify(obj, null, 1) + '\n', 'utf8')
    const dest = join(values.out, rel)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, buf)
    files[rel] = { sha256: sha(buf), bytes: buf.length }
  }
  const rawSources = JSON.parse(readFileSync(values.sources, 'utf8'))
  for (const [key, entry] of Object.entries(rawSources)) {
    entry.humanSpeech = key === 'D21'
  }
  writeJson('labels/decisions.json', decisions)
  writeJson('gate-report.json', report)
  writeJson('sources.json', rawSources)
  if (values.audit)
    writeJson('labels/naturalness-audit.json', JSON.parse(readFileSync(values.audit, 'utf8')))
  if (values.hear) writeGzJsonl(values.out, 'labels/hear.jsonl.gz', readLines(values.hear), files)

  // Copy referenced FLAC files and write AudioFolder metadata.csv.
  const metaCsv = ['file_name,turn_id,script_id,split,lang,voice,noisy,synthetic,speech_end_ms']
  for (const s of [...tuning, ...holdout, ...diagnostic]) {
    for (const t of s.turns) {
      const src = join(values.audio, t.audio)
      const rel = join('audio', t.audio)
      const dest = join(values.out, rel)
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(src, dest)
      const buf = readFileSync(dest)
      files[rel] = { sha256: sha(buf), bytes: buf.length }
      const relFromAudio = t.audio.replace(/\\/g, '/')
      metaCsv.push(
        `${relFromAudio},${t.id},${s.id},${s.split},${s.lang},${t.voice},${t.noisy},${t.synthetic},${t.speechEndMs}`,
      )
    }
  }
  const csvBuf = Buffer.from(metaCsv.join('\n') + '\n', 'utf8')
  writeFileSync(join(values.out, 'audio', 'metadata.csv'), csvBuf)
  files['audio/metadata.csv'] = { sha256: sha(csvBuf), bytes: csvBuf.length }

  const readmeBuf = Buffer.from(
    cardMarkdown(report, diagnostic.length, votes.length, decisions.length),
    'utf8',
  )
  writeFileSync(join(values.out, 'README.md'), readmeBuf)

  const manifest = {
    generatedBy: 'bench/dataset/pack.mjs',
    seed: 20261214,
    rVersion: report.rVersion,
    files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))),
  }
  writeFileSync(join(values.out, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n')
  console.log(
    `packed into ${values.out}: tuning=${tuning.length}, holdout=${holdout.length}, diagnostic=${diagnostic.length}, files=${Object.keys(files).length}`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) main()
