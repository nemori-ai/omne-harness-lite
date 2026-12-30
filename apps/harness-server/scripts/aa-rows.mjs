import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  byLocation,
  describeFinding,
  readTrustConfig,
  scanIssuerCalls,
  scanTrustedReads,
} from './aa-source.mjs'

const SOURCE = 'docs/architecture/runtime/application-assembly.md'
const ROW_CELL = /^`([a-z0-9][a-z0-9-]*)`$/
const NAME_TOKEN = /`([A-Za-z][A-Za-z0-9]*)`/g
const STATE_ITEM = /^`([A-Za-z_$][A-Za-z0-9_$]*)`（([^／）]+)／([^／）]+)／([^／）]+)）$/u
const STATE_KINDS = new Set(['视图', '活体', '作业', '信号', '上限', '进程自己的', '固定的'])

class ParseError extends Error {
  constructor(reason, line) {
    super(`aa-rows: parse ${reason} line ${line}`)
  }
}

const cells = line =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cell.trim())

function findTable(lines, from, to, header) {
  for (let i = from; i < to; i++) {
    if (!lines[i].startsWith('|')) continue
    const head = cells(lines[i])
    if (head.length < header.length || header.some((h, k) => head[k] !== h)) continue
    const rows = []
    for (let j = i + 2; j < to && lines[j].startsWith('|'); j++)
      rows.push({ line: j + 1, cells: cells(lines[j]) })
    return rows
  }
  return null
}

function rowIdOf(row) {
  const match = ROW_CELL.exec(row.cells[0] ?? '')
  if (match === null) throw new ParseError('bad-id-cell', row.line)
  return match[1]
}

function parseStatesCell(cell, line) {
  if (cell === '无') return []
  const parts = cell
    .split('；')
    .map(s => s.trim())
    .filter(Boolean)
  if (parts.length === 0) throw new ParseError('bad-locality-cell', line)
  return parts.map(part => {
    const m = STATE_ITEM.exec(part)
    if (m === null || !STATE_KINDS.has(m[2])) throw new ParseError('bad-locality-item', line)
    return { name: m[1], kind: m[2], scope: m[3], scenario: m[4] }
  })
}

export function extract(markdown) {
  const lines = markdown.split(/\r?\n/)
  const start = lines.indexOf('## 插件树')
  if (start < 0) throw new ParseError('missing-section', 0)
  let end = lines.findIndex((line, i) => i > start && line.startsWith('## '))
  if (end < 0) end = lines.length

  const treeRows = findTable(lines, start + 1, end, ['行 id'])
  if (treeRows === null) throw new ParseError('missing-table', start + 1)
  const rows = []
  for (const row of treeRows) {
    const id = rowIdOf(row)
    if (rows.includes(id)) throw new ParseError('duplicate-id', row.line)
    rows.push(id)
  }

  const sub = lines.findIndex((line, i) => i > start && i < end && line === '### 受信子树')
  let trusted = null
  if (sub >= 0) {
    let subEnd = lines.findIndex((line, i) => i > sub && i < end && /^#{2,3} /.test(line))
    if (subEnd < 0) subEnd = end
    const table = findTable(lines, sub + 1, subEnd, ['行 id', '可见的受信名'])
    if (table === null) throw new ParseError('missing-trusted-table', sub + 1)
    trusted = []
    for (const row of table) {
      const id = rowIdOf(row)
      if (!rows.includes(id)) throw new ParseError('trusted-unknown-row', row.line)
      if (trusted.some(entry => entry.row === id))
        throw new ParseError('duplicate-trusted-row', row.line)
      const names = [...(row.cells[1] ?? '').matchAll(NAME_TOKEN)].map(m => m[1])
      if (names.length === 0) throw new ParseError('bad-names-cell', row.line)
      trusted.push({ row: id, names })
    }
  }

  const locSub = lines.findIndex((line, i) => i > start && i < end && line === '### 内存状态登记')
  let locality = null
  if (locSub >= 0) {
    let locEnd = lines.findIndex((line, i) => i > locSub && i < end && /^#{2,3} /.test(line))
    if (locEnd < 0) locEnd = end
    const table = findTable(lines, locSub + 1, locEnd, ['行 id', '内存状态登记'])
    if (table === null) throw new ParseError('missing-locality-table', locSub + 1)
    locality = []
    for (const row of table) {
      const id = rowIdOf(row)
      if (!rows.includes(id)) throw new ParseError('locality-unknown-row', row.line)
      if (locality.some(entry => entry.row === id))
        throw new ParseError('duplicate-locality-row', row.line)
      locality.push({ row: id, states: parseStatesCell(row.cells[1] ?? '', row.line) })
    }
  }

  return { source: SOURCE, rows, trusted, locality }
}

const canonical = snapshot =>
  `${JSON.stringify(
    {
      source: snapshot.source,
      rows: snapshot.rows,
      trusted: snapshot.trusted,
      ...(snapshot.locality === null || snapshot.locality === undefined
        ? {}
        : { locality: snapshot.locality }),
    },
    null,
    2,
  )}\n`

export function diff(aa, rows) {
  const out = []
  for (const id of aa.rows) if (!rows.rows.includes(id)) out.push(`+${id}`)
  for (const id of rows.rows) if (!aa.rows.includes(id)) out.push(`-${id}`)
  if (out.length === 0) {
    aa.rows.forEach((id, i) => {
      if (id !== rows.rows[i]) out.push(`order ${i} aa=${id} rows=${rows.rows[i]}`)
    })
  }
  const scopeOf = snapshot => new Map((snapshot.trusted ?? []).map(e => [e.row, e.names.join(',')]))
  const a = scopeOf(aa)
  const r = scopeOf(rows)
  for (const id of new Set([...a.keys(), ...r.keys()])) {
    if (a.get(id) !== r.get(id))
      out.push(`scope ${id} aa=${a.get(id) ?? '-'} rows=${r.get(id) ?? '-'}`)
  }
  if ((aa.trusted === null) !== (rows.trusted === null)) {
    out.push(
      `scope-table aa=${aa.trusted === null ? 'none' : 'present'} rows=${rows.trusted === null ? 'none' : 'present'}`,
    )
  }
  const locOf = snapshot =>
    new Map(
      (snapshot.locality ?? []).map(e => [
        e.row,
        e.states.map(s => `${s.name}:${s.kind}/${s.scope}/${s.scenario}`).join(','),
      ]),
    )
  const la = locOf(aa)
  const lr = locOf(rows)
  for (const id of new Set([...la.keys(), ...lr.keys()])) {
    if (la.get(id) !== lr.get(id))
      out.push(`locality ${id} aa=${la.get(id) ?? '-'} rows=${lr.get(id) ?? '-'}`)
  }
  return out
}

const HERE = dirname(fileURLToPath(import.meta.url))
const USAGE =
  'usage: aa-rows.mjs <check|write> --aa <AA path> --rows <JSON path> [--no-source | --src <dir> --repo <dir> --trust-config <JSON path>]'

function parseArgs(argv) {
  const [command, ...rest] = argv
  const opts = {}
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--no-source') opts['--no-source'] = true
    else opts[rest[i]] = rest[++i]
  }
  if ((command !== 'check' && command !== 'write') || !opts['--aa'] || !opts['--rows']) {
    throw new Error(USAGE)
  }
  return {
    command,
    aaPath: opts['--aa'],
    rowsPath: opts['--rows'],
    source:
      opts['--no-source'] === true
        ? null
        : {
            srcRoot: resolve(opts['--src'] ?? resolve(HERE, '../src')),
            repoRoot: resolve(opts['--repo'] ?? resolve(HERE, '../../..')),
            configPath: resolve(opts['--trust-config'] ?? resolve(HERE, 'aa-trust-config.json')),
          },
  }
}

function checkSources(aa, { srcRoot, repoRoot, configPath }) {
  const config = readTrustConfig(configPath)
  const findings = [
    ...scanTrustedReads({
      srcRoot,
      repoRoot,
      trusted: aa.trusted,
      rowIds: aa.rows,
      pending: config.pending,
    }),
    ...scanIssuerCalls({
      repoRoot,
      roots: config.issuerScanRoots,
      callSites: config.issuerCallSites,
      definitionOwners: config.issuerDefinition,
    }),
  ].sort(byLocation)
  const failing = findings.filter(f => !f.pending)
  const pending = findings.filter(f => f.pending)
  const tableNames = new Set((aa.trusted ?? []).flatMap(entry => entry.names))
  for (const name of config.pending) {
    const state = tableNames.has(name) ? 'enforced (listed in the trusted table)' : 'report-only'
    const own = pending.filter(f => f.name === name)
    console.log(
      `aa-rows: pending ${name} ${state} findings=${own.length}${own.length > 0 ? ` files=${new Set(own.map(f => f.file)).size}` : ''}`,
    )
  }
  for (const f of pending) console.log(`aa-rows: pending-finding ${describeFinding(f)}`)
  if (failing.length === 0) {
    console.log(`aa-rows: source ok trusted-names=${tableNames.size}`)
    return 0
  }
  console.error(['aa-rows: source violations', ...failing.map(describeFinding)].join('\n'))
  return 1
}

function readContent(text) {
  try {
    return JSON.stringify(JSON.parse(text))
  } catch {
    return undefined
  }
}

function main(argv) {
  const { command, aaPath, rowsPath, source } = parseArgs(argv)
  const aa = extract(readFileSync(aaPath, 'utf8'))
  if (command === 'write') {
    writeFileSync(rowsPath, canonical(aa))
    return 0
  }
  const committed = readFileSync(rowsPath, 'utf8')
  // The content is compared, not the layout: a formatter may lay the same snapshot out its own way.
  const content = readContent(committed)
  if (content === JSON.stringify(JSON.parse(canonical(aa)))) {
    console.log(
      `aa-rows: ok rows=${aa.rows.length} trusted=${aa.trusted === null ? 'none' : aa.trusted.length}`,
    )
    return source === null ? 0 : checkSources(aa, source)
  }
  let items
  try {
    items = diff(aa, JSON.parse(committed))
  } catch {
    items = ['snapshot is not a valid row snapshot']
  }
  if (items.length === 0) items = ['snapshot differs in a field the lists above do not name']
  console.error(['aa-rows: mismatch', ...items].join('\n'))
  return 1
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof ParseError ? error.message : `aa-rows: ${error.message}`)
  process.exitCode = 2
}
