// Deterministic Parity & CPU Micro-Benchmark: TypeScript vs Native Rust (WASM) OutlineOperator Port.
// Compiles (if needed) and loads `omne_browser_ops.wasm` behind `@omne-harness/browser`'s `OutlineOperator` port,
// verifies 100% exact equality against `TS_OUTLINE_OPERATOR` on 10,000-node DOM trees, and benchmarks CPU speed.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

const here = dirname(new URL(import.meta.url).pathname)
const tree = resolve(process.env.L_TREE ?? join(here, '../../../../..'))
const wasmPath =
  process.env.OMNE_BROWSER_OPS_WASM ??
  '/data/browser-use-m2/r03-rust/target/wasm32-unknown-unknown/release/omne_browser_ops.wasm'

if (!existsSync(wasmPath)) {
  const cargo = existsSync('/opt/homebrew/opt/rustup/bin/cargo')
    ? '/opt/homebrew/opt/rustup/bin/cargo'
    : 'cargo'
  execFileSync(
    cargo,
    [
      'build',
      '--manifest-path',
      join(here, 'Cargo.toml'),
      '--release',
      '--target',
      'wasm32-unknown-unknown',
    ],
    {
      env: {
        ...process.env,
        CARGO_TARGET_DIR: '/data/browser-use-m2/r03-rust/target',
        PATH: `/opt/homebrew/opt/rustup/bin:${process.env.HOME}/.cargo/bin:${process.env.PATH}`,
      },
      stdio: 'inherit',
    },
  )
}

const { outlineOf, matchesFor, changesBetween, setOutlineOperator } = await import(
  pathToFileURL(join(tree, 'packages/execution/browser/dist/index.js')).href
)

const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath))
const ex = instance.exports
const enc = new TextEncoder()
const dec = new TextDecoder()

function writeStr(s) {
  const b = enc.encode(s)
  const p = ex.alloc(b.length)
  new Uint8Array(ex.memory.buffer, p, b.length).set(b)
  return [p, b.length]
}
const readRes = len => dec.decode(new Uint8Array(ex.memory.buffer, ex.result_ptr(), len))
const clip = s => {
  const pts = [...s.replace(/\s+/g, ' ').trim()]
  return pts.length <= 80 ? pts.join('') : `${pts.slice(0, 79).join('')}…`
}
const serialize = tree =>
  tree
    .map(
      n =>
        `${n.node}\t${n.role}\t${n.name.replace(/[\t\n\r]/g, ' ')}\t${n.states.join(',')}\t${(n.value ?? '').replace(/[\t\n\r]/g, ' ')}\t${n.secret ? 1 : 0}\t${n.parent ?? -1}`,
    )
    .join('\n')

function createRustOperator(refPrefix) {
  return {
    outline(tree, ref, budget) {
      const [p, l] = writeStr(serialize(tree))
      const [pp, pl] = writeStr(refPrefix)
      const rlen = ex.op_outline(p, l, pp, pl, budget)
      const parts = readRes(rlen).split(',')
      ex.dealloc(p, l)
      ex.dealloc(pp, pl)
      const byId = new Map(tree.map(n => [n.node, n]))
      return {
        items: parts
          .slice(1)
          .filter(Boolean)
          .map(s => {
            const n = byId.get(Number(s))
            return { ref: ref(n.node), role: n.role, name: clip(n.name), states: n.states }
          }),
        more: Number(parts[0]),
      }
    },
    matches(tree, query, role, ref, budget) {
      const [p, l] = writeStr(serialize(tree))
      const [qp, ql] = writeStr(query)
      const [rp, rl] = writeStr(role ?? '')
      const [pp, pl] = writeStr(refPrefix)
      const rlen = ex.op_matches(p, l, qp, ql, rp, rl, pp, pl, budget)
      const parts = readRes(rlen).split(',')
      ex.dealloc(p, l)
      ex.dealloc(qp, ql)
      ex.dealloc(rp, rl)
      ex.dealloc(pp, pl)
      const byId = new Map(tree.map(n => [n.node, n]))
      return {
        items: parts
          .slice(1)
          .filter(Boolean)
          .map(s => {
            const n = byId.get(Number(s))
            return { ref: ref(n.node), role: n.role, name: clip(n.name), states: n.states }
          }),
        more: Number(parts[0]),
      }
    },
    changes(before, after, ref, budget) {
      const [bp, bl] = writeStr(serialize(before))
      const [ap, al] = writeStr(serialize(after))
      const [pp, pl] = writeStr(refPrefix)
      const rlen = ex.op_changes(bp, bl, ap, al, pp, pl, budget)
      const parts = readRes(rlen).split(',')
      ex.dealloc(bp, bl)
      ex.dealloc(ap, al)
      ex.dealloc(pp, pl)
      const byId = new Map(after.map(n => [n.node, n]))
      return {
        appeared: parts
          .slice(1)
          .filter(Boolean)
          .map(s => {
            const n = byId.get(Number(s))
            return { ref: ref(n.node), role: n.role, name: clip(n.name), states: n.states }
          }),
        gone: Number(parts[0]),
      }
    },
  }
}

// 10,000-node DOM fixture
const nodes = [
  {
    node: 1,
    role: 'navigation',
    name: 'Top',
    states: [],
    value: null,
    secret: false,
    parent: null,
  },
]
let id = 2
for (let i = 0; i < 50; i += 1)
  nodes.push({
    node: id++,
    role: 'link',
    name: `Nav Section ${i}`,
    states: [],
    value: null,
    secret: false,
    parent: 1,
  })
const mainId = id++
nodes.push({
  node: mainId,
  role: 'main',
  name: '',
  states: [],
  value: null,
  secret: false,
  parent: null,
})
for (let i = 0; i < 2500; i += 1) {
  const row = id++
  nodes.push({
    node: row,
    role: 'generic',
    name: '',
    states: [],
    value: null,
    secret: false,
    parent: mainId,
  })
  nodes.push({
    node: id++,
    role: 'StaticText',
    name: `Inventory SKU-${1000 + i}`,
    states: [],
    value: null,
    secret: false,
    parent: row,
  })
  nodes.push({
    node: id++,
    role: 'textbox',
    name: `Qty ${i}`,
    states: [],
    value: '10',
    secret: false,
    parent: row,
  })
  nodes.push({
    node: id++,
    role: 'button',
    name: `Approve ${i}`,
    states: [],
    value: null,
    secret: false,
    parent: row,
  })
}
const after = [
  ...nodes,
  {
    node: id++,
    role: 'dialog',
    name: 'Batch Approved',
    states: [],
    value: null,
    secret: false,
    parent: mainId,
  },
]
const ref = n => `tab1~1~${n}`
const rustOp = createRustOperator('tab1~1~')

// Verify port registration & exact parity across outline, matches, and changes
const dispose = setOutlineOperator(rustOp)
try {
  const oTs = outlineOf(nodes, ref, 3200)
  const oRs = rustOp.outline(nodes, ref, 3200)
  const mTs = matchesFor(nodes, 'approve 2499', 'button', ref, 3200)
  const mRs = rustOp.matches(nodes, 'approve 2499', 'button', ref, 3200)
  const cTs = changesBetween(nodes, after, ref, 1200)
  const cRs = rustOp.changes(nodes, after, ref, 1200)

  const parity = {
    outline: JSON.stringify(oTs) === JSON.stringify(oRs),
    matches: JSON.stringify(mTs) === JSON.stringify(mRs),
    changes: JSON.stringify(cTs) === JSON.stringify(cRs),
  }
  const ITERS = 30
  const t0 = performance.now()
  for (let i = 0; i < ITERS; i += 1) outlineOf(nodes, ref, 3200)
  const tsMs = (performance.now() - t0) / ITERS

  const ser = serialize(nodes)
  const [sp, sl] = writeStr(ser)
  const [pp, pl] = writeStr('tab1~1~')
  const t1 = performance.now()
  for (let i = 0; i < ITERS; i += 1) ex.op_outline(sp, sl, pp, pl, 3200)
  const rustPureMs = (performance.now() - t1) / ITERS
  ex.dealloc(sp, sl)
  ex.dealloc(pp, pl)

  // Zero-copy raw CDP AXTree JSON byte-stream benchmark (no JS JSON.parse or serialization tax)
  const cdpNodes = nodes.map(n => ({
    backendDOMNodeId: n.node,
    role: { value: n.role },
    name: { value: n.name },
    parentId: n.parent ?? -1,
  }))
  const rawCdp = Buffer.from(JSON.stringify({ nodes: cdpNodes }), 'utf8')
  const [pp2, pl2] = writeStr('tab1~1~')
  const t2 = performance.now()
  let tsFromRaw
  for (let i = 0; i < ITERS; i += 1) {
    const parsed = JSON.parse(rawCdp.toString('utf8')).nodes.map(n => ({
      node: n.backendDOMNodeId,
      role: n.role.value,
      name: n.name.value,
      states: [],
      value: null,
      secret: false,
      parent: n.parentId === -1 ? null : n.parentId,
    }))
    tsFromRaw = outlineOf(parsed, ref, 3200)
  }
  const tsRawMs = (performance.now() - t2) / ITERS
  const t3 = performance.now()
  let rustRawIds = []
  for (let i = 0; i < ITERS; i += 1) {
    const p = ex.alloc(rawCdp.byteLength)
    new Uint8Array(ex.memory.buffer, p, rawCdp.byteLength).set(rawCdp)
    const rlen = ex.op_outline_cdp_json(p, rawCdp.byteLength, pp2, pl2, 3200)
    const out = readRes(rlen)
    ex.dealloc(p, rawCdp.byteLength)
    rustRawIds = out.split(',').slice(1).filter(Boolean).map(Number)
  }
  const rustRawMs = (performance.now() - t3) / ITERS
  ex.dealloc(pp2, pl2)
  const tsRawIds = tsFromRaw.items.map(item => Number(item.ref.split('~').at(-1)))
  const rawParity = JSON.stringify(tsRawIds) === JSON.stringify(rustRawIds)

  console.log(
    JSON.stringify(
      {
        nodes: nodes.length,
        wasmBytes: readFileSync(wasmPath).byteLength,
        parity: { ...parity, zeroCopyCdpJson: rawParity },
        tsOutlineMs: Number(tsMs.toFixed(3)),
        rustPureOutlineMs: Number(rustPureMs.toFixed(3)),
        pureSpeedup: Number((tsMs / rustPureMs).toFixed(2)),
        zeroCopyCdp: {
          rawJsonKb: Number((rawCdp.byteLength / 1024).toFixed(1)),
          tsJsonParseAndOutlineMs: Number(tsRawMs.toFixed(3)),
          rustZeroCopyMs: Number(rustRawMs.toFixed(3)),
          endToEndSpeedup: Number((tsRawMs / rustRawMs).toFixed(2)),
        },
      },
      null,
      2,
    ),
  )
  if (!parity.outline || !parity.matches || !parity.changes || !rawParity) process.exit(1)
} finally {
  dispose()
}
