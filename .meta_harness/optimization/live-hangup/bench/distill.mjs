// Distils the recorded calls of the hang-up topic into data/: one gzipped JSONL per set (one call per line, every
// event kept except the commentary the replay never reads), the scripts, labels, questions and instructions the calls
// were recorded with, the side-path answer layers, and a manifest with the hash of every file and the facts of every set.
// usage: node distill.mjs <raw dir> <data dir> [--verify] [--archive <tar.gz of the raw dir>]
//   <raw dir>: the directory the calls were recorded into (eval-503 of #2163); <data dir>: live-hangup/data.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import { join } from 'node:path'

const [RAW, OUT, ...flags] = process.argv.slice(2)
if (!RAW || !OUT)
  throw new Error('usage: node distill.mjs <raw dir> <data dir> [--verify] [--archive <tar.gz>]')
const VERIFY = flags.includes('--verify')
const ARCHIVE = flags.includes('--archive') ? flags[flags.indexOf('--archive') + 1] : undefined
const DROPPED = new Set(['session.commentary.appended'])

// Which instructions each set was recorded with. Evidence: opt/j/round8-note.md ("the 32 calls recorded with the closing
// line ... the 434 earlier calls ... their model was not told how to close"), opt/j/build-on.mjs (mtona, mtonb) and
// opt/j/build-done.mjs (mtdone) write and hash front-close.txt.
const SETS = [
  {
    name: 'dev3',
    kind: 'single',
    runs: 'research/rec/runs/dev3',
    instructions: 'front.txt',
    role2163: '#2154 的调试集；#2163 里参与调优与交叉验证',
  },
  {
    name: 'fresh',
    kind: 'single',
    runs: 'research/rec/runs/fresh',
    instructions: 'front.txt',
    role2163: '#2154 的全新测试集；#2163 里参与调优与交叉验证',
  },
  {
    name: 'mtdev',
    kind: 'multi',
    runs: 'opt/mt/rec/runs/mtdev',
    instructions: 'front.txt',
    role2163: '调优与交叉验证',
  },
  {
    name: 'mtheld',
    kind: 'multi',
    runs: 'opt/mt/rec/runs/mtheld',
    instructions: 'front.txt',
    role2163: '名字是留出；#2163 收口时与其余几套一起参与调优与交叉验证',
  },
  {
    name: 'mtfresh',
    kind: 'multi',
    runs: 'opt/mt/rec/runs/mtfresh',
    instructions: 'front.txt',
    role2163: '名字是新鲜集；#2163 收口时与其余几套一起参与调优与交叉验证',
  },
  {
    name: 'mtona',
    kind: 'multi',
    runs: 'opt/mt/rec/runs/mtona',
    instructions: 'front-close.txt',
    role2163: '第七、八轮：改交代后的对照（预先登记）',
  },
  {
    name: 'mtonb',
    kind: 'multi',
    runs: 'opt/mt/rec/runs/mtonb',
    instructions: 'front-close.txt',
    role2163: '第七、八轮：改交代后的对照（预先登记）',
  },
  {
    name: 'mtdone',
    kind: 'multi',
    runs: 'opt/mt/rec/runs/mtdone',
    instructions: 'front-close.txt',
    role2163: '第八轮的确认',
  },
]
const COPIES = [
  ['single/items.json', 'research/rec/set.json'],
  ['single/scripts.json', 'research/rec/calls.json'],
  ['single/questions.json', 'research/rec/questions-dev3.json'],
  ['multi/items.json', 'opt/mt/rec/set.json'],
  ['multi/scripts.json', 'opt/mt/rec/calls.json'],
  ['multi/questions.json', 'opt/mt/rec/questions.json'],
  ['multi/questions-fresh.json', 'opt/mt/rec/questions-fresh.json'],
  ['instructions/front.txt', 'research/rec/front.txt'],
  ['instructions/front-close.txt', 'opt/mt/rec/front-close.txt'],
]
const SIDE = [
  ['side/caller-wording.jsonl.gz', 'opt/side2-mix.jsonl'],
  ['side/model-offers-close.jsonl.gz', 'opt/mt/side-rec.jsonl'],
  ['side/model-lets-go.jsonl.gz', 'opt/mt/side-rec2.jsonl'],
]

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const raw = path => join(RAW, path)
const out = path => join(OUT, path)
const runsOf = dir =>
  readdirSync(raw(dir))
    .filter(file => file.endsWith('.json'))
    .sort()
    .map(file => JSON.parse(readFileSync(join(raw(dir), file), 'utf8')))
const distilled = run => ({
  ...run,
  events: run.events.filter(event => !DROPPED.has(event.e?.type)),
})
const lineOf = run => JSON.stringify(distilled(run))

if (VERIFY) {
  let same = 0
  let total = 0
  for (const set of SETS) {
    const kept = gunzipSync(readFileSync(out(`${set.kind}/${set.name}.jsonl.gz`)))
      .toString('utf8')
      .trimEnd()
      .split('\n')
    const runs = runsOf(set.runs)
    total += runs.length
    if (kept.length !== runs.length)
      throw new Error(`${set.name}: ${kept.length} lines kept, ${runs.length} recorded`)
    runs.forEach((run, at) => {
      if (kept[at] === lineOf(run)) same += 1
      else console.log(`${set.name}: call ${run.call.id} differs`)
    })
  }
  console.log(`${same}/${total} calls identical to their recording (commentary dropped)`)
  if (same !== total) process.exitCode = 1
} else {
  const files = {}
  const record = (path, bytes, lines) => {
    files[path] = {
      sha256: sha(bytes),
      bytes: bytes.length,
      ...(lines === undefined ? {} : { lines }),
    }
  }
  for (const dir of ['single', 'multi', 'instructions', 'side'])
    mkdirSync(out(dir), { recursive: true })
  for (const [to, from] of COPIES) {
    copyFileSync(raw(from), out(to))
    record(to, readFileSync(out(to)))
  }
  if (sha(readFileSync(raw('opt/mt/rec/front.txt'))) !== files['instructions/front.txt'].sha256)
    throw new Error('the two front.txt the old calls were recorded with differ')
  for (const [to, from] of SIDE) {
    const text = readFileSync(raw(from))
    const gz = gzipSync(text, { level: 9 })
    writeFileSync(out(to), gz)
    record(to, gz, text.toString('utf8').trimEnd().split('\n').length)
  }
  const sets = {}
  for (const set of SETS) {
    const runs = runsOf(set.runs)
    const gz = gzipSync(runs.map(lineOf).join('\n') + '\n', { level: 9 })
    const path = `${set.kind}/${set.name}.jsonl.gz`
    writeFileSync(out(path), gz)
    record(path, gz, runs.length)
    const scripts =
      JSON.parse(readFileSync(out(`${set.kind}/scripts.json`), 'utf8'))[set.name] ?? []
    const recorded = new Set(runs.map(run => run.call.id))
    const log = readFileSync(raw(`${set.runs}.log`), 'utf8')
      .trimEnd()
      .split('\n')
    const answers = new Set()
    const models = new Set()
    for (const run of runs)
      for (const { e } of run.events)
        if (e?.type === 'decision.event') {
          models.add(e.event.decision.model)
          for (const answer of e.event.decision.answers) answers.add(answer.name)
        }
    sets[set.name] = {
      kind: set.kind,
      file: path,
      calls: runs.length,
      callsWithError: runs.filter(run => run.error !== null).length,
      languages: Object.fromEntries(
        [...new Set(runs.map(run => run.call.lang))]
          .sort()
          .map(lang => [lang, runs.filter(run => run.call.lang === lang).length]),
      ),
      voices: [...new Set(runs.map(run => run.call.voice))].sort(),
      scriptsListed: scripts.length,
      scriptsNotRecorded: scripts
        .filter(script => !recorded.has(script.id))
        .map(script => script.id),
      recordingLog: {
        firstLine: log[0].slice(0, 24),
        lastLine: log.at(-1).slice(0, 24),
        okLines: log.filter(line => line.includes(' ok total ')).length,
        errorLines: log.filter(line => line.includes(' ERROR ')).length,
      },
      instructions: `instructions/${set.instructions}`,
      questionsAsked: [...answers].sort(),
      decisionModels: [...models].sort(),
      role2163: set.role2163,
    }
  }
  const archived = ARCHIVE === undefined ? null : readFileSync(ARCHIVE)
  const rawArchive =
    archived === null
      ? null
      : {
          where: '本机主检出的 tmp/archive/，不在仓库里',
          name: ARCHIVE.split('/').at(-1),
          sha256: sha(archived),
          bytes: archived.length,
        }
  const manifest = {
    generatedBy: 'bench/distill.mjs',
    droppedEventTypes: [...DROPPED],
    rawArchive,
    files,
    sets,
  }
  writeFileSync(out('manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  console.log(`wrote ${Object.keys(files).length} files and ${SETS.length} sets into ${OUT}`)
}
