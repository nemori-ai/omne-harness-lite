// Writes the index and the manifest of the goal topic's data: data/index/{parents,products,worlds}-{tuning,heldout,fresh}.jsonl
// and data/manifest.json (sha256, bytes and lines of every data file). usage: node bench/manifest.mjs [--check]
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'

const DATA = new URL('../data/', import.meta.url)
const read = path => readFileSync(new URL(path, DATA))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const list = dir =>
  existsSync(new URL(dir, DATA))
    ? readdirSync(new URL(dir, DATA))
        .filter(f => f.endsWith('.json'))
        .sort()
    : []

const sliceOfSplit = split =>
  split === 'heldout' ? 'heldout' : split === 'fresh' ? 'fresh' : 'tuning'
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
    language: parent.language ?? 'zh',
    group: parent.group ?? (/^p3[5678]-/u.test(parent.id) ? 'wordcount-journey' : parent.id),
    attendance: parent.attendance,
    origin: originOf(parent.source),
    source: parent.source,
    formerSplit: parent.split,
    slice: sliceOfSplit(parent.split),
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
    language: product.language ?? 'zh',
    group: product.group ?? product.id,
    slice: product.split ?? 'tuning',
    criteria: product.criteria.length,
    breaks: product.breaks.length,
    source: product.source,
  }
})

const worlds = list('worlds/').map(file => {
  const world = JSON.parse(read(`worlds/${file}`).toString('utf8'))
  return {
    id: world.id,
    file: `worlds/${file}`,
    family: world.family,
    slice: world.split,
    diagnostic: world.diagnostic,
    language: world.language,
    scenario: world.scenario,
    reachability: world.reachability,
    category: world.category,
    requirements: world.requirements.length,
    protectedFiles: world.protectedFiles.length,
  }
})

const lines = rows =>
  rows.length === 0 ? '' : `${rows.map(row => JSON.stringify(row)).join('\n')}\n`
const SLICES = ['tuning', 'heldout', 'fresh']
const written = {
  'index/parents.jsonl': lines(parents),
  'index/products.jsonl': lines(products),
  'index/worlds.jsonl': lines(worlds),
}
for (const slice of SLICES) {
  written[`index/parents-${slice}.jsonl`] = lines(parents.filter(r => r.slice === slice))
  written[`index/products-${slice}.jsonl`] = lines(products.filter(r => r.slice === slice))
  written[`index/worlds-${slice}.jsonl`] = lines(worlds.filter(r => r.slice === slice))
}

const files = {}
for (const [path, text] of Object.entries(written)) {
  files[path] = {
    sha256: sha(Buffer.from(text)),
    bytes: Buffer.byteLength(text),
    lines: text === '' ? 0 : text.trimEnd().split('\n').length,
  }
}
const dataPaths = [
  ...parents.map(p => p.file),
  ...products.map(p => p.file),
  ...worlds.map(w => w.file),
  'signoff.json',
]
for (const path of dataPaths) {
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
      slices: count(parents, p => p.slice),
      languages: count(parents, p => p.language),
      attendance: count(parents, p => p.attendance),
      origins: count(parents, p => p.origin),
      formerSplits: count(parents, p => p.formerSplit),
    },
    products: {
      rows: products.length,
      slices: count(products, p => p.slice),
      languages: count(products, p => p.language),
      criteria: products.reduce((n, p) => n + p.criteria, 0),
      breaks: products.reduce((n, p) => n + p.breaks, 0),
    },
    worlds: {
      rows: worlds.length,
      slices: count(worlds, w => w.slice),
      diagnostic: worlds.filter(w => w.diagnostic).length,
      languages: count(worlds, w => w.language),
      scenarios: count(worlds, w => w.scenario),
      reachability: count(worlds, w => w.reachability),
      categories: count(worlds, w => w.category),
    },
  },
}
written['manifest.json'] = `${JSON.stringify(manifest, null, 2)}\n`

if (process.argv.includes('--check')) {
  const stale = Object.entries(written)
    .filter(
      ([path, text]) => !existsSync(new URL(path, DATA)) || read(path).toString('utf8') !== text,
    )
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
    `wrote ${parents.length} parents (${manifest.sets.parents.cases} cases), ${products.length} products, and ${worlds.length} task worlds`,
  )
}
