#!/usr/bin/env node
// Whether every topic can still be worked on with the product of this tree: each topic's own checks that cost no model
// money, on the data its pin names. Build the tree first (pnpm run build); the deployment lanes are told apart by --deploy.
// usage: node usable.mjs [--topic <name>]... [--deploy]
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { AREA, pinnedData } from './pinned-data.mjs'

const TREE = resolve(AREA, '../..')
const argv = process.argv.slice(2)
const deploy = argv.includes('--deploy')
const asked = argv.flatMap((word, at) => (word === '--topic' ? [argv[at + 1]] : []))
const unknown = argv.filter((word, at) => !['--deploy', '--topic'].includes(word) && argv[at - 1] !== '--topic')
if (unknown.length > 0) {
  console.error(`usable.mjs: ${unknown.join(' ')} is not an option; see the head of this file`)
  process.exit(2)
}
const work = mkdtempSync(join(tmpdir(), 'usable-'))
const node = (...args) => ['node', ...args]
const python = (...args) => ['python3', '-I', ...args]
const bench = (...args) => ['pnpm', 'run', '-s', 'bench', ...args]
const loads = data => [
  ...['uv', 'run', '--no-project', '--with', 'datasets==5.2.0'],
  ...['python', '-I', join(AREA, 'protocol/tools/load_check.py'), data],
]

/** Each check: its name, where it runs, its command; `deploys` ones start the product. `data` is the checkout of the pin. */
const TOPICS = {
  'live-hangup': () => [
    ['outcomes', '', node('bench/outcomes.mjs')],
    ['replay on the product', '', node('bench/replay.mjs', TREE)],
    ['data loads', '', loads('data')],
  ],
  'live-delegation': data => [
    ['opening from the product', '', node('bench/lib/product.mjs')],
    ['papers', '', node('bench/report/build.mjs', '--topic', '.', '--data', join(data, 'live-delegation'), '--check')],
    ['joint reports', '', node('bench/joint/build-joint-report.mjs', '--check')],
    ['ledger', '', node('bench/joint/verify-ledger.mjs')],
  ],
  compaction: data => [
    ['the shipped compactor', '', [
      ...['uv', 'run', '--no-project', '--python', '3.13', '--with', 'tiktoken', '--with', 'httpx', '--with', 'numpy'],
      ...['python', 'bench/eval/shipped_check.py', join(data, 'compaction')],
    ]],
    ['readings of the shipped compactor', '', python('bench/eval/shipped_readings.py', '--check')],
    ['r03 paper', '', python('bench/eval/build_r03_metrics.py', '--check')],
    ['r02 paper', '', python('bench/eval/render_paper.py', '--check')],
  ],
  goal: () => [
    ['parents', 'bench', bench('validate')],
    ['products', 'bench', bench('examine', 'validate')],
    ['worlds', 'bench', bench('world', 'validate')],
    ['manifest', 'bench', node('manifest.mjs', '--check')],
    ['papers', 'bench', node('papers.mjs', '--check')],
    { name: 'gauge on a deployment', deploys: true, at: 'bench', run: () => [
      ...bench('world', 'gauge', '--key-file', join(homedir(), '.omne-e2e-key')),
      ...['--credential-file', credential()],
    ] },
  ],
  'official-tools-use': data => [
    ['tool declarations', '', node('bench/run/tool_lever.mjs', 'selftest')],
    ['no scenario words', '', node('bench/run/tool_lever.mjs', 'check-literals')],
    ['gold steps', '', node('bench/run/gold-check.mjs', join(data, 'official-tools-use'))],
    ['papers', '', python('bench/papers.py', '--check')],
  ],
  'browser-use': () => [
    ['scoring and accounting', '', node('--test', 'bench/product/product.test.mjs')],
    ['the model of the accounting', '', node(join(TREE, 'scripts/check-tla-ts.mjs'), ...['record', 'bad-record'].map(name =>
      join(AREA, `browser-use/bench/product/verification/${name}.tla.ts`)))],
    ['the browser on the sandbox', '', node('bench/stage0/run_stage0.mjs', '--tree', TREE, '--out', join(work, 'stage0.json'))],
  ],
  'computer-use': data => [
    ['bench', 'bench', ['pnpm', 'run', 'test:fast']],
    ['data', 'bench', bench('verify', '--checkout', data)],
  ],
  authoring: data => [
    ['coverage', '', node('bench/coverage.mjs', '--check')],
    { name: 'a checker on a deployment', deploys: true, at: '', run: () => [
      ...node('bench/run.mjs', '--set', 'dev', '--task', 'a-german-memos', '--reference', 'yes'),
      ...['--parallel', '1', '--out', join(work, 'authoring'), '--install', join(work, 'install')],
    ] },
  ],
}

function credential() {
  const file = join(work, 'credential')
  writeFileSync(file, `usable-${Math.random().toString(36).slice(2)}${String(Date.now())}\n`, { mode: 0o600 })
  return file
}

const names = asked.length > 0 ? asked : readdirSync(AREA).filter(name => existsSync(join(AREA, name, 'problem.md')))
const rows = []
for (const topic of names) {
  if (TOPICS[topic] === undefined) {
    rows.push([topic, 'no check is named for it here', 'red', ''])
    continue
  }
  let data
  try {
    data = existsSync(join(AREA, topic, 'data-pin.json')) ? pinnedData(topic) : undefined
  } catch (failure) {
    rows.push([topic, 'pinned data', 'red', String(failure.message)])
    continue
  }
  for (const each of TOPICS[topic](data)) {
    const check = Array.isArray(each) ? { name: each[0], at: each[1], run: () => each[2] } : each
    if (check.deploys === true && !deploy) {
      rows.push([topic, check.name, 'not run', 'give --deploy'])
      continue
    }
    const [command, ...args] = check.run()
    const done = spawnSync(command, args, {
      cwd: join(AREA, topic, check.at),
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      env: { ...process.env, L_TREE: TREE, TMPDIR: work, ...(data === undefined ? {} : { OMNE_BENCHMARKS_DIR: data }) },
    })
    const said = `${done.stdout ?? ''}${done.stderr ?? ''}`
    const log = join(work, `${topic}-${check.name.replaceAll(' ', '-')}.log`)
    writeFileSync(log, said)
    const last = said.trim().split('\n').at(-1) ?? ''
    rows.push([topic, check.name, done.status === 0 ? 'green' : 'red', done.status === 0 ? last.slice(0, 90) : log])
    console.error(rows.at(-1).join('\t'))
  }
}
console.log(rows.map(row => row.join('\t')).join('\n'))
process.exit(rows.some(([, , how]) => how === 'red') ? 1 : 0)
