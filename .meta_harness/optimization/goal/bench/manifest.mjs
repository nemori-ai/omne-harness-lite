// Writes the index and the manifest of the goal topic's data: data/index/{parents,products}.jsonl (one row per parent
// session and per product, the rows the dataset card loads) and data/manifest.json (sha256, bytes and lines of every
// data file). usage: node bench/manifest.mjs [--check]   (--check exits 1 when the files on disk differ)
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'

const DATA = new URL('../data/', import.meta.url)
const read = path => readFileSync(new URL(path, DATA))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const list = dir =>
  readdirSync(new URL(dir, DATA))
    .filter(f => f.endsWith('.json'))
    .sort()
// The language of a parent: the script of its purpose. Every parent so far is Chinese.
const languageOf = text => (/[一-鿿]/u.test(text) ? 'zh' : 'en')
const originOf = source =>
  source.startsWith('devai:')
    ? 'devai'
    : source.startsWith('real session')
      ? 'real-session'
      : source.startsWith('written for')
        ? 'written'
        : 'constructed'

const parents = list('parents/').map(file => {
  const parent = JSON.parse(read(`parents/${file}`).toString('utf8'))
  return {
    id: parent.id,
    file: `parents/${file}`,
    title: parent.title,
    language: languageOf(parent.draft.purpose),
    attendance: parent.attendance,
    origin: originOf(parent.source),
    source: parent.source,
    formerSplit: parent.split,
    criteria: parent.draft.criteria.length,
    mutations: parent.mutations.length,
    cases: parent.mutations.length + 1,
  }
})
const products = list('products/').map(file => {
  const product = JSON.parse(read(`products/${file}`).toString('utf8'))
  return {
    id: product.id,
    file: `products/${file}`,
    purpose: product.purpose,
    criteria: product.criteria.length,
    breaks: product.breaks.length,
    source: product.source,
  }
})
const lines = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n'
const written = { 'index/parents.jsonl': lines(parents), 'index/products.jsonl': lines(products) }
const files = {}
for (const [path, text] of Object.entries(written))
  files[path] = {
    sha256: sha(Buffer.from(text)),
    bytes: Buffer.byteLength(text),
    lines: text.trimEnd().split('\n').length,
  }
for (const path of [...parents.map(p => p.file), ...products.map(p => p.file), 'signoff.json']) {
  const bytes = read(path)
  files[path] = { sha256: sha(bytes), bytes: bytes.length }
}
const count = (rows, key) =>
  Object.fromEntries(
    [...new Set(rows.map(key))].sort().map(v => [v, rows.filter(r => key(r) === v).length]),
  )
const manifest = {
  generatedBy: 'bench/manifest.mjs',
  files,
  sets: {
    parents: {
      rows: parents.length,
      cases: parents.reduce((n, p) => n + p.cases, 0),
      languages: count(parents, p => p.language),
      attendance: count(parents, p => p.attendance),
      origins: count(parents, p => p.origin),
      formerSplits: count(parents, p => p.formerSplit),
    },
    products: {
      rows: products.length,
      criteria: products.reduce((n, p) => n + p.criteria, 0),
      breaks: products.reduce((n, p) => n + p.breaks, 0),
    },
  },
}
written['manifest.json'] = JSON.stringify(manifest, null, 2) + '\n'
if (process.argv.includes('--check')) {
  const stale = Object.entries(written)
    .filter(([path, text]) => read(path).toString('utf8') !== text)
    .map(([path]) => path)
  console.log(
    stale.length === 0
      ? 'data index and manifest match the data files'
      : `stale: ${stale.join(', ')}; run node bench/manifest.mjs`,
  )
  if (stale.length > 0) process.exitCode = 1
} else {
  mkdirSync(new URL('index/', DATA), { recursive: true })
  for (const [path, text] of Object.entries(written)) writeFileSync(new URL(path, DATA), text)
  console.log(
    `wrote ${parents.length} parents (${manifest.sets.parents.cases} cases) and ${products.length} products`,
  )
}
