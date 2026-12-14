#!/usr/bin/env node
// Build a normalized pool of caller-request candidates from pinned public sources.
//
// Usage: node pool.mjs --raw <cacheDir> --out <outDir> [--check]
//   --raw   download cache; each file is <cacheDir>/<sourceKey>/<basename>.
//           Reused when its sha256 matches PINS. A missing pin is computed and
//           printed (paste it into PINS). A mismatch exits 1.
//   --out   writes pool.jsonl, sources.json and audio/ under this directory.
//   --check re-verifies every cached file against PINS, re-derives pool.jsonl in
//           memory and compares it byte-for-byte with the existing file.
//
// Node ESM, no npm dependencies beyond Node 22 built-ins. Parquet is read by
// shelling out to `uv run --no-project --with pyarrow==19.0.1 python -I`.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const READ_ON = '2026-12-14'

// pyarrow 19.0.1 publishes a wheel for CPython 3.13, not for the host's default
// 3.14 (which falls back to a source build). Pin the interpreter so the pinned
// pyarrow resolves from a wheel and the run stays reproducible.
const PY =
  process.env.POOL_PYTHON ??
  '/Users/ec2-user/.local/share/uv/python/cpython-3.13-macos-aarch64-none/bin/python3.13'

// Set from the CLI arguments in main().
let RAW_DIR = ''
let OUT_DIR = ''

// ---------------------------------------------------------------------------
// PINS: full commit SHAs (HF revision / GitHub commit) or a tarball sha256.
// Empty string => first run: download, hash, print, fill in, re-run.
// ---------------------------------------------------------------------------
const PINS = {
  // D20 MASSIVE 1.1 — S3 tarball, immutable by content.
  'D20.tar.gz': '4cba5faa11c71437928e17cb1b9b3d8b8e727e7ea363a3a9a8045e19c0491577',
  // D22 When2Call — HF nvidia/When2Call
  'D22.test.jsonl': '8c3694e583eeeb8dbc297e6cd90da70efc68efa4b6adb7227523e828c6b7b14c',
  // D23 BFCL irrelevance — HF gorilla-llm/Berkeley-Function-Calling-Leaderboard
  'D23.irrelevance.json': '975f51c51f688649fd190078efd87081241e0a326f9114a2ea3c1ca2440d8690',
  'D23.live_irrelevance.json': '0d259e1c3ab6ba06c2a51911e2f49ecaa2eac3723a4a14f183a7687955e61338',
  // D25 ScreenQA — GitHub google-research-datasets/screen_qa
  'D25.short_test.json': 'dfe055f73e40beeb587b134ff0e79e03aec416f0426543226e4e9a39ea0d7037',
  // D26 WebArena — GitHub web-arena-x/webarena
  'D26.test_raw.json': '7b50386fd69163dbc05d615d834df4c6ed2c35596e97a1b10d17451c02537652',
  // D27 OSWorld — GitHub xlang-ai/OSWorld (index; the 368 per-task JSONs are
  // pinned by the commit SHA in their URLs)
  'D27.test_all.json': '47c54203369bd438abf279f6b9836bffc5aa43de6cbaccdfed546993f3fe9149',
  // D29 Qulac — GitHub aliannejadi/qulac
  'D29.qulac.json': 'da3c775efcb88e0cb48a530445812ee2a896d36b443459c7847cfdcef8024838',
  // D30 AmbigQA — HF sewon/ambig_qa
  'D30.light_validation.parquet':
    'bdb0ad1c39e6df47372d38c9b82505d8d790053cd736d497fb7c387c2223121f',
  // D21 MInDS-14 — HF PolyAI/minds14, parquet per locale
  'D21.en-US.parquet': '37004471dc896ce20771b3fdda0ee8fb33ec7a030fb4e2fd047c561ec0a1ee30',
  'D21.fr-FR.parquet': '84b20ae271f627474ee3f8140c5d0b64a8f09a8c3d4f4ba8c2a6ee0dec8c295c',
  'D21.ru-RU.parquet': '2846c833feb8f341086f33335582a411f968da62e0ce6d4a589ca5a61830c79b',
  'D21.ko-KR.parquet': 'c2c1521e82803365dc31a7e27b8c9c337cf781d81f5e64712b12c1746af9fe4d',
  'D21.zh-CN.parquet': 'cea0246e1a54afe5a3ab9d9542baa53c7cb45fc8f4e28e7872ebafefb25ba99d',
}

const REVISIONS = {
  D20: { kind: 'tarball-sha256', value: '' }, // filled from PINS['D20.tar']
  D22: { kind: 'hf', repo: 'nvidia/When2Call', sha: '0582f7749df63a96fdc3070932e83e72396ace53' },
  D23: {
    kind: 'hf',
    repo: 'gorilla-llm/Berkeley-Function-Calling-Leaderboard',
    sha: '61fc0608cfd831fcfbbaa676ebdfef0ed963eeda',
  },
  D25: {
    kind: 'github',
    repo: 'google-research-datasets/screen_qa',
    sha: '1dfdbccaf56948821b5fa8ffe5d186fe4751e46d',
  },
  D26: {
    kind: 'github',
    repo: 'web-arena-x/webarena',
    sha: 'dce04686a56253aefba7b18a4fa0937cf1dc987b',
  },
  D27: {
    kind: 'github',
    repo: 'xlang-ai/OSWorld',
    sha: '10f830d8af0557c72c4a43b7a8a9e49fce09e3cd',
  },
  D29: {
    kind: 'github',
    repo: 'aliannejadi/qulac',
    sha: '89d156280b75b2107bec9d719bfcbab76e54ce96',
  },
  D30: { kind: 'hf', repo: 'sewon/ambig_qa', sha: 'e969d0132f4dd28c2939d55be34f1788c00ccfe7' },
  D21: { kind: 'hf', repo: 'PolyAI/minds14', sha: '40ce77cb32a384e4d50a568e1ec39ac804019d33' },
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const log = msg => process.stderr.write(msg + '\n')

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function mkdirp(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

function writeFileAtomic(file, data) {
  mkdirp(path.dirname(file))
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, data)
  fs.renameSync(tmp, file)
}

function parseJsonl(buf) {
  return buf
    .toString('utf8')
    .split('\n')
    .filter(l => l.trim())
    .map(l => JSON.parse(l))
}

function readJsonl(file) {
  return parseJsonl(fs.readFileSync(file))
}

// Run a Python snippet with pyarrow; return its stdout. The snippet gets the
// file path(s) as argv, so no untrusted data is ever interpolated into code.
function runPy(script, args) {
  return execFileSync(
    'uv',
    [
      'run',
      '--no-project',
      '--python',
      PY,
      '--with',
      'pyarrow==19.0.1',
      'python',
      '-I',
      '-c',
      script,
      ...args,
    ],
    {
      encoding: 'utf8',
      maxBuffer: 1 << 30,
    },
  )
}

const PY_READ_PARQUET = `
import sys, json
import pyarrow.parquet as pq
table = pq.read_table(sys.argv[1])
cols = table.column_names
out = []
for i in range(table.num_rows):
    out.append({c: table[c][i].as_py() for c in cols})
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`

function readParquet(file) {
  return JSON.parse(runPy(PY_READ_PARQUET, [file]))
}

// WAV sample rate lives at byte offset 24 of the RIFF header.
const PY_WAV_RATE = `
import sys, json
out = {}
for p in sys.argv[1:]:
    with open(p, 'rb') as f:
        head = f.read(64)
    out[p] = int.from_bytes(head[24:28], 'little') if len(head) >= 28 else 0
sys.stdout.write(json.dumps(out))
`

function wavRates(files) {
  if (files.length === 0) return {}
  // Chunk to avoid a very long argv.
  const out = {}
  for (let i = 0; i < files.length; i += 500) {
    Object.assign(out, JSON.parse(runPy(PY_WAV_RATE, files.slice(i, i + 500))))
  }
  return out
}

// ---------------------------------------------------------------------------
// Download with cache + pin verification
// ---------------------------------------------------------------------------
const missingPins = []

function cachedPath(sourceKey, basename) {
  return path.join(RAW_DIR, sourceKey, basename)
}

function cacheFile(sourceKey, basename, url, { required = true, immutable = false } = {}) {
  const file = cachedPath(sourceKey, basename)
  const pinKey = `${sourceKey}.${basename}`
  const pin = PINS[pinKey]

  if (fs.existsSync(file)) {
    const digest = sha256(fs.readFileSync(file))
    if (pin && digest !== pin) {
      log(`MISMATCH ${pinKey}: ${file}\n  expected ${pin}\n  got      ${digest}`)
      process.exit(1)
    }
    if (!pin && !immutable)
      missingPins.push({ key: pinKey, file, sha256: digest, bytes: fs.statSync(file).size })
    return file
  }

  if (!required) return null

  log(`download ${url}`)
  mkdirp(path.dirname(file))
  // --fail keeps an HTTP error body from being written as the payload.
  execFileSync('curl', ['-sSL', '--fail', '--retry', '3', '--retry-delay', '2', '-o', file, url], {
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const digest = sha256(fs.readFileSync(file))
  if (pin && digest !== pin) {
    log(`MISMATCH ${pinKey} after download: ${file}\n  expected ${pin}\n  got      ${digest}`)
    process.exit(1)
  }
  if (!pin && !immutable)
    missingPins.push({ key: pinKey, file, sha256: digest, bytes: fs.statSync(file).size })
  return file
}

function fetchBuffer(url) {
  return execFileSync('curl', ['-sSL', '--fail', '--retry', '3', '--retry-delay', '2', url], {
    encoding: 'buffer',
    maxBuffer: 1 << 30,
  })
}

// ---------------------------------------------------------------------------
// Row construction
// ---------------------------------------------------------------------------
function makeRow(src, srcId, lang, text, meta, licence = 'open', audio = null) {
  return { src, srcId, lang, text, meta, licence, audio }
}

// Per-source collector: applies the empty-text drop, then the within-source
// exact-duplicate drop (same lang + same trimmed text + same meta), keeping the
// first. The meta is part of the key because some sources deliberately repeat
// one text with different gold answers (When2Call's tool-set variants), and
// collapsing those would delete labels rather than duplicates.
class Collector {
  constructor(src) {
    this.src = src
    this.rows = []
    this.empty = 0
    this.duplicate = 0
    this.seen = new Set()
  }
  add(row) {
    const text = (row.text ?? '').trim()
    if (text === '') {
      this.empty += 1
      return
    }
    const key = `${row.lang}\u0000${text}\u0000${JSON.stringify(row.meta ?? {})}`
    if (this.seen.has(key)) {
      this.duplicate += 1
      return
    }
    this.seen.add(key)
    this.rows.push({ ...row, text })
  }
  get cleaning() {
    return { empty: this.empty, duplicate: this.duplicate }
  }
}

// ---------------------------------------------------------------------------
// D20 MASSIVE 1.1 — S3 tarball, 8 locales
// ---------------------------------------------------------------------------
const MASSIVE_LOCALES = [
  ['en-US', 'en'],
  ['zh-CN', 'zh'],
  ['fr-FR', 'fr'],
  ['ru-RU', 'ru'],
  ['ar-SA', 'ar'],
  ['ja-JP', 'ja'],
  ['ko-KR', 'ko'],
  ['ms-MY', 'ms'],
]
const MASSIVE_URL =
  'https://amazon-massive-nlu-dataset.s3.amazonaws.com/amazon-massive-dataset-1.1.tar.gz'

function buildD20() {
  const c = new Collector('D20')
  const tar = cacheFile('D20', 'tar.gz', MASSIVE_URL)
  for (const [locale, lang] of MASSIVE_LOCALES) {
    const member = `1.1/data/${locale}.jsonl`
    const out = execFileSync('tar', ['-xzOf', tar, member], {
      encoding: 'utf8',
      maxBuffer: 1 << 28,
    })
    for (const row of parseJsonl(out)) {
      // MASSIVE shares `id` across locales, so the id is namespaced by lang.
      c.add(
        makeRow('D20', `${lang}/${row.id}`, lang, row.utt ?? '', {
          locale,
          partition: row.partition,
          scenario: row.scenario,
          intent: row.intent,
        }),
      )
    }
  }
  return { collector: c, files: [{ url: MASSIVE_URL, file: tar }] }
}

// ---------------------------------------------------------------------------
// D22 When2Call — HF nvidia/When2Call
// ---------------------------------------------------------------------------
function buildD22() {
  const c = new Collector('D22')
  const url = `https://huggingface.co/datasets/nvidia/When2Call/resolve/${REVISIONS.D22.sha}/test/when2call_test_mcq.jsonl`
  const file = cacheFile('D22', 'test.jsonl', url)
  for (const row of readJsonl(file)) {
    // source_id groups one question asked under several tool sets, so it is not
    // unique; uuid is. The behaviour label is part of the identity because the
    // same question is gold-labelled differently per tool set.
    c.add(
      makeRow('D22', String(row.uuid), 'en', row.question ?? '', {
        behaviour: row.correct_answer,
        toolsCount: Array.isArray(row.tools) ? row.tools.length : 0,
        sourceId: row.source_id,
        source: row.source,
      }),
    )
  }
  return { collector: c, files: [{ url, file }] }
}

// ---------------------------------------------------------------------------
// D23 BFCL irrelevance — HF gorilla-llm/Berkeley-Function-Calling-Leaderboard
// ---------------------------------------------------------------------------
function bfclQuestion(row) {
  // question is a list of turns; each turn is a list of messages.
  const parts = []
  for (const turn of row.question ?? []) {
    for (const msg of turn) {
      if (msg.role === 'user') parts.push(msg.content)
    }
  }
  return parts.join('\n')
}

function buildD23() {
  const c = new Collector('D23')
  const files = []
  for (const [basename, remote, required] of [
    ['irrelevance.json', 'BFCL_v3_irrelevance.json', true],
    ['live_irrelevance.json', 'BFCL_v3_live_irrelevance.json', false],
  ]) {
    const url = `https://huggingface.co/datasets/gorilla-llm/Berkeley-Function-Calling-Leaderboard/resolve/${REVISIONS.D23.sha}/${remote}`
    const file = cacheFile('D23', basename, url, { required })
    if (!file) continue
    files.push({ url, file })
    for (const row of parseJsonl(fs.readFileSync(file))) {
      c.add(
        makeRow('D23', String(row.id), 'en', bfclQuestion(row), {
          functionsCount: Array.isArray(row.function) ? row.function.length : 0,
          live: basename.startsWith('live'),
        }),
      )
    }
  }
  return { collector: c, files }
}

// ---------------------------------------------------------------------------
// D25 ScreenQA — GitHub google-research-datasets/screen_qa
// ---------------------------------------------------------------------------
function buildD25() {
  const c = new Collector('D25')
  const url = `https://raw.githubusercontent.com/${REVISIONS.D25.repo}/${REVISIONS.D25.sha}/short_answers/test.json`
  const file = cacheFile('D25', 'short_test.json', url)
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  // image_id repeats (several questions per screen), so the srcId is the
  // row's own index in the file, which is stable and unique.
  data.forEach((row, i) => {
    c.add(makeRow('D25', String(i), 'en', row.question ?? '', { imageId: row.image_id }))
  })
  return { collector: c, files: [{ url, file }] }
}

// ---------------------------------------------------------------------------
// D26 WebArena — GitHub web-arena-x/webarena
// ---------------------------------------------------------------------------
function buildD26() {
  const c = new Collector('D26')
  const url = `https://raw.githubusercontent.com/${REVISIONS.D26.repo}/${REVISIONS.D26.sha}/config_files/test.raw.json`
  const file = cacheFile('D26', 'test_raw.json', url)
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  for (const row of data) {
    c.add(
      makeRow('D26', String(row.task_id), 'en', row.intent ?? '', {
        sites: row.sites,
        taskId: row.task_id,
      }),
    )
  }
  return { collector: c, files: [{ url, file }] }
}

// ---------------------------------------------------------------------------
// D27 OSWorld — GitHub xlang-ai/OSWorld
// The task index lists <domain>/<id>; each task is its own small JSON.
// ---------------------------------------------------------------------------
function buildD27() {
  const c = new Collector('D27')
  const indexUrl = `https://raw.githubusercontent.com/${REVISIONS.D27.repo}/${REVISIONS.D27.sha}/evaluation_examples/test_all.json`
  const indexFile = cacheFile('D27', 'test_all.json', indexUrl)
  const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'))

  const tasks = []
  for (const [domain, ids] of Object.entries(index)) {
    for (const id of ids) tasks.push({ domain, id })
  }
  tasks.sort((a, b) => (a.domain + a.id < b.domain + b.id ? -1 : 1))

  const treeUrl = `https://api.github.com/repos/${REVISIONS.D27.repo}/git/trees/${REVISIONS.D27.sha}?recursive=1`
  const tree = JSON.parse(fetchBuffer(treeUrl).toString('utf8'))
  const known = new Set((tree.tree ?? []).map(e => e.path))

  const files = [{ url: indexUrl, file: indexFile }]
  for (const { domain, id } of tasks) {
    const rel = `evaluation_examples/examples/${domain}/${id}.json`
    if (!known.has(rel)) {
      log(`D27 missing in tree: ${rel}`)
      continue
    }
    const url = `https://raw.githubusercontent.com/${REVISIONS.D27.repo}/${REVISIONS.D27.sha}/${rel}`
    // The URL carries the full commit SHA, so the bytes are immutable by
    // construction; the commit is the pin for all 368 task files.
    const file = cacheFile('D27', path.join('tasks', `${domain}__${id}.json`), url, {
      immutable: true,
    })
    files.push({ url, file })
    const task = JSON.parse(fs.readFileSync(file, 'utf8'))
    c.add(makeRow('D27', `${domain}/${id}`, 'en', task.instruction ?? '', { domain, id }))
  }
  return { collector: c, files }
}

// ---------------------------------------------------------------------------
// D29 Qulac — GitHub aliannejadi/qulac
// qulac.json is column-oriented. The ambiguous initial query is the topic;
// one row per topic keeps the smallest stable set.
// ---------------------------------------------------------------------------
function buildD29() {
  const c = new Collector('D29')
  const url = `https://raw.githubusercontent.com/${REVISIONS.D29.repo}/${REVISIONS.D29.sha}/data/qulac/qulac.json`
  const file = cacheFile('D29', 'qulac.json', url)
  const cols = JSON.parse(fs.readFileSync(file, 'utf8'))
  const keys = Object.keys(cols.topic_id).sort((a, b) => Number(a) - Number(b))
  const seenTopics = new Set()
  for (const i of keys) {
    const topicId = cols.topic_id[i]
    if (seenTopics.has(topicId)) continue
    seenTopics.add(topicId)
    c.add(
      makeRow('D29', String(topicId), 'en', cols.topic[i] ?? '', {
        topicId,
        topicType: cols.topic_type[i],
      }),
    )
  }
  return { collector: c, files: [{ url, file }] }
}

// ---------------------------------------------------------------------------
// D30 AmbigQA — HF sewon/ambig_qa, light validation
// ---------------------------------------------------------------------------
function buildD30() {
  const c = new Collector('D30')
  const url = `https://huggingface.co/datasets/sewon/ambig_qa/resolve/${REVISIONS.D30.sha}/light/validation-00000-of-00001.parquet`
  const file = cacheFile('D30', 'light_validation.parquet', url)
  for (const row of readParquet(file)) {
    const types = row.annotations?.type ?? []
    c.add(
      makeRow('D30', String(row.id), 'en', row.question ?? '', {
        ambiguous: types.includes('multipleQAs'),
        annotationTypes: types,
      }),
    )
  }
  return { collector: c, files: [{ url, file }] }
}

// ---------------------------------------------------------------------------
// D21 MInDS-14 — HF PolyAI/minds14, one parquet per locale, 8 kHz WAV audio
// ---------------------------------------------------------------------------
const MIND14_LOCALES = [
  ['en-US', 'en'],
  ['fr-FR', 'fr'],
  ['ru-RU', 'ru'],
  ['ko-KR', 'ko'],
  ['zh-CN', 'zh'],
]

const PY_MIND14 = `
import sys, json, os
import pyarrow.parquet as pq
parquet_path, out_dir = sys.argv[1], sys.argv[2]
os.makedirs(out_dir, exist_ok=True)
table = pq.read_table(parquet_path)
cols = table.column_names
out = []
for i in range(table.num_rows):
    rec = {c: table[c][i].as_py() for c in cols}
    audio = rec.get('audio') or {}
    raw = audio.get('bytes')
    # The row's path is "<locale>~<INTENT>/<name>.wav" and <name> repeats across
    # intents, so the intent must be part of the output filename or clips would
    # overwrite each other.
    rel = rec.get('path') or ''
    parts = rel.split('/')
    intent_dir = parts[0].split('~', 1)[1] if '~' in parts[0] else 'unknown'
    wav = parts[-1]
    dest_name = intent_dir + '__' + wav
    if raw is not None and wav:
        with open(os.path.join(out_dir, dest_name), 'wb') as f:
            f.write(raw)
    out.append({'id': rel, 'wav': dest_name, 'transcription': rec.get('transcription') or '',
                'intent_class': rec.get('intent_class'), 'english_transcription': rec.get('english_transcription') or ''})
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`

function buildD21() {
  const c = new Collector('D21')
  const files = []
  const audioDir = path.join(OUT_DIR, 'audio', 'minds14')
  for (const [locale, lang] of MIND14_LOCALES) {
    const url = `https://huggingface.co/datasets/PolyAI/minds14/resolve/${REVISIONS.D21.sha}/${locale}/train-00000-of-00001.parquet`
    const file = cacheFile('D21', `${locale}.parquet`, url)
    files.push({ url, file })
    const dest = path.join(audioDir, lang)
    mkdirp(dest)
    const rows = JSON.parse(runPy(PY_MIND14, [file, dest]))
    const wavs = rows.map(r => path.join(dest, r.wav)).filter(p => fs.existsSync(p))
    const rates = wavRates(wavs)
    for (const row of rows) {
      const abs = path.join(dest, row.wav)
      const rate = rates[abs] ?? 0
      c.add(
        makeRow(
          'D21',
          row.id,
          lang,
          row.transcription,
          {
            intentClass: row.intent_class,
            englishTranscription: row.english_transcription,
          },
          'open',
          fs.existsSync(abs) ? { path: path.relative(OUT_DIR, abs), rate } : null,
        ),
      )
    }
  }
  return { collector: c, files }
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------
const BUILDERS = [
  [
    'D20',
    buildD20,
    'MASSIVE 1.1',
    'https://amazon-massive-nlu-dataset.s3.amazonaws.com/amazon-massive-dataset-1.1.tar.gz',
    { spdx: 'CC-BY-4.0', category: 'open' },
  ],
  [
    'D21',
    buildD21,
    'MInDS-14',
    'https://huggingface.co/datasets/PolyAI/minds14',
    { spdx: 'CC-BY-4.0', category: 'open' },
  ],
  [
    'D22',
    buildD22,
    'When2Call',
    'https://huggingface.co/datasets/nvidia/When2Call',
    { spdx: 'CC-BY-4.0', category: 'open' },
  ],
  [
    'D23',
    buildD23,
    'BFCL irrelevance',
    'https://huggingface.co/datasets/gorilla-llm/Berkeley-Function-Calling-Leaderboard',
    { spdx: 'Apache-2.0', category: 'open' },
  ],
  [
    'D25',
    buildD25,
    'ScreenQA',
    'https://github.com/google-research-datasets/screen_qa',
    { spdx: 'CC-BY-4.0', category: 'open' },
  ],
  [
    'D26',
    buildD26,
    'WebArena',
    'https://github.com/web-arena-x/webarena',
    { spdx: 'Apache-2.0', category: 'open' },
  ],
  [
    'D27',
    buildD27,
    'OSWorld',
    'https://github.com/xlang-ai/OSWorld',
    { spdx: 'Apache-2.0', category: 'open' },
  ],
  [
    'D29',
    buildD29,
    'Qulac',
    'https://github.com/aliannejadi/qulac',
    { spdx: 'MIT', category: 'open' },
  ],
  [
    'D30',
    buildD30,
    'AmbigQA',
    'https://huggingface.co/datasets/sewon/ambig_qa',
    { spdx: 'CC-BY-SA-3.0', category: 'open' },
  ],
]

function fileRecord(url, file) {
  const buf = fs.readFileSync(file)
  return { url, sha256: sha256(buf), bytes: buf.length }
}

function buildAll() {
  const rows = []
  const sources = {}
  for (const [key, fn, name, url, licence] of BUILDERS) {
    log(`build ${key} ${name}`)
    const { collector, files } = fn()
    // push(...rows) overflows the stack at MASSIVE's ~132k rows.
    for (const row of collector.rows) rows.push(row)
    sources[key] = {
      name,
      url,
      files: files.map(f => fileRecord(f.url, f.file)),
      revision:
        REVISIONS[key].kind === 'tarball-sha256' ? PINS['D20.tar.gz'] || '' : REVISIONS[key].sha,
      licence,
      readOn: READ_ON,
      rows: collector.rows.length,
      cleaning: collector.cleaning,
    }
  }
  rows.sort((a, b) =>
    a.src + a.srcId < b.src + b.srcId ? -1 : a.src + a.srcId > b.src + b.srcId ? 1 : 0,
  )
  return { rows, sources }
}

function serializePool(rows) {
  return (
    rows
      .map(r =>
        JSON.stringify({
          src: r.src,
          srcId: r.srcId,
          lang: r.lang,
          text: r.text,
          meta: r.meta,
          licence: r.licence,
          audio: r.audio,
        }),
      )
      .join('\n') + (rows.length ? '\n' : '')
  )
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = { raw: null, out: null, check: false }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--raw') args.raw = argv[++i]
    else if (a === '--out') args.out = argv[++i]
    else if (a === '--check') args.check = true
    else if (a === '--help' || a === '-h') {
      process.stdout.write('usage: node pool.mjs --raw <cacheDir> --out <outDir> [--check]\n')
      process.exit(0)
    } else {
      log(`unknown argument: ${a}`)
      process.exit(2)
    }
  }
  if (!args.raw || !args.out) {
    log('both --raw and --out are required')
    process.exit(2)
  }
  return args
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  RAW_DIR = path.resolve(args.raw)
  OUT_DIR = path.resolve(args.out)
  mkdirp(RAW_DIR)
  mkdirp(OUT_DIR)

  const { rows, sources } = buildAll()

  if (missingPins.length) {
    log('\n=== MISSING PINS: paste into PINS ===')
    for (const m of missingPins) log(`${m.key}: ${m.sha256}  (${m.bytes} bytes)  ${m.file}`)
    process.exit(1)
  }

  const poolText = serializePool(rows)
  const poolFile = path.join(OUT_DIR, 'pool.jsonl')

  if (args.check) {
    if (!fs.existsSync(poolFile)) {
      log(`--check: ${poolFile} does not exist`)
      process.exit(1)
    }
    const existing = fs.readFileSync(poolFile, 'utf8')
    const ok = existing === poolText
    log(
      `--check: pool.jsonl ${ok ? 'identical' : 'DIFFERS'} (${Buffer.byteLength(poolText)} bytes, ${rows.length} rows)`,
    )
    process.exit(ok ? 0 : 1)
  }

  writeFileAtomic(poolFile, poolText)
  writeFileAtomic(path.join(OUT_DIR, 'sources.json'), JSON.stringify(sources, null, 2) + '\n')
  log(`wrote ${poolFile} (${rows.length} rows) and sources.json`)
}

main()
