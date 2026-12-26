// heap-owners.mjs <snapshot> [--min <MB>] [--depth <n>] [--cut <Class.field>]...
// Who owns the memory of a V8 heap snapshot. Without --cut: the dominator tree, children folded by kind.
// With --cut: how much each of those fields keeps alive that nothing else does, alone and all together.
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    min: { type: 'string', default: '8' },
    depth: { type: 'string', default: '10' },
    cut: { type: 'string', multiple: true, default: [] },
  },
})
if (positionals.length !== 1) throw new Error('give one .heapsnapshot file')

// A snapshot outgrows the longest string, so its two number arrays are read from the bytes.
function load(path) {
  const bytes = readFileSync(path)
  const start = name => bytes.indexOf(`"${name}":[`)
  const head = bytes.subarray(0, start('nodes')).toString().replace(/,\s*$/, '')
  const { snapshot } = JSON.parse(`${head}}`)
  const numbers = (name, length) => {
    const out = new Float64Array(length)
    let at = start(name) + name.length + 4
    let count = 0
    let value = 0
    let inside = false
    for (; bytes[at] !== 0x5d; at += 1) {
      const digit = bytes[at] - 48
      if (digit >= 0 && digit <= 9) {
        value = value * 10 + digit
        inside = true
      } else if (inside) {
        out[count++] = value
        value = 0
        inside = false
      }
    }
    if (inside) out[count++] = value
    if (count !== length) throw new Error(`${name}: read ${count} of ${length} numbers`)
    return out
  }
  const { node_fields: nodeFields, edge_fields: edgeFields } = snapshot.meta
  const strings = bytes.subarray(bytes.lastIndexOf('"strings":[') + 10, bytes.lastIndexOf('}'))
  return {
    meta: snapshot.meta,
    nodes: numbers('nodes', snapshot.node_count * nodeFields.length),
    edges: numbers('edges', snapshot.edge_count * edgeFields.length),
    strings: JSON.parse(strings.toString()),
  }
}

const { meta, nodes, edges, strings } = load(positionals[0])
const NODE = meta.node_fields.length
const EDGE = meta.edge_fields.length
const field = name => meta.node_fields.indexOf(name)
const [TYPE, NAME, SIZE, EDGES] = ['type', 'name', 'self_size', 'edge_count'].map(field)
const count = nodes.length / NODE
const first = new Uint32Array(count + 1)
for (let node = 0; node < count; node += 1)
  first[node + 1] = first[node] + nodes[node * NODE + EDGES]
const typeOf = node => meta.node_types[0][nodes[node * NODE + TYPE]]
const nameOf = node => strings[nodes[node * NODE + NAME]]
const edgeType = edge => meta.edge_types[0][edges[edge * EDGE]]
const target = edge => edges[edge * EDGE + 2] / NODE
const edgeName = edge =>
  ['element', 'hidden'].includes(edgeType(edge)) ? '[]' : strings[edges[edge * EDGE + 1]]
const pairs = strings.map(text => text.includes('part of key'))

// The table of a WeakMap does not hold its values; their keys do.
const holds = (from, edge) => {
  const type = edgeType(edge)
  if (type === 'weak' || type === 'shortcut') return false
  return !(type === 'internal' && typeOf(from) === 'array' && pairs[edges[edge * EDGE + 1]])
}
const mb = bytes => (bytes / 2 ** 20).toFixed(1)

function aliveWithout(cut) {
  const seen = new Uint8Array(count)
  const queue = new Int32Array(count)
  let read = 0
  let written = 1
  let bytes = 0
  seen[0] = 1
  while (read < written) {
    const node = queue[read++]
    bytes += nodes[node * NODE + SIZE]
    for (let edge = first[node]; edge < first[node + 1]; edge += 1) {
      if (cut.has(edge) || !holds(node, edge) || seen[target(edge)] === 1) continue
      seen[target(edge)] = 1
      queue[written++] = target(edge)
    }
  }
  return bytes
}

function printCuts(fields) {
  const all = aliveWithout(new Set())
  console.log(`alive ${mb(all)} MB`)
  const every = new Set()
  for (const asked of fields) {
    const [owner, name] = asked.split('.')
    const cut = new Set()
    for (let node = 0; node < count; node += 1) {
      if (nameOf(node) !== owner || typeOf(node) !== 'object') continue
      for (let edge = first[node]; edge < first[node + 1]; edge += 1)
        if (edgeType(edge) === 'property' && edgeName(edge) === name) cut.add(edge)
    }
    for (const edge of cut) every.add(edge)
    console.log(`${asked} x${cut.size}: ${mb(all - aliveWithout(cut))} MB`)
  }
  if (fields.length > 1) console.log(`together: ${mb(all - aliveWithout(every))} MB`)
}

// The dominators after Cooper, Harvey and Kennedy: one pass a round over the nodes in reverse post order.
function dominators() {
  const order = new Int32Array(count).fill(-1)
  const post = new Int32Array(count)
  const via = new Int32Array(count).fill(-1)
  const next = first.slice(0, count)
  const seen = new Uint8Array(count)
  const stack = [0]
  let done = 0
  seen[0] = 1
  while (stack.length > 0) {
    const node = stack.at(-1)
    let deeper = false
    while (!deeper && next[node] < first[node + 1]) {
      const edge = next[node]++
      if (!holds(node, edge) || seen[target(edge)] === 1) continue
      seen[target(edge)] = 1
      via[target(edge)] = edge
      stack.push(target(edge))
      deeper = true
    }
    if (deeper) continue
    order[node] = done
    post[done++] = node
    stack.pop()
  }
  const start = new Uint32Array(count + 1)
  const eachHold = visit => {
    for (let node = 0; node < count; node += 1)
      if (seen[node] === 1)
        for (let edge = first[node]; edge < first[node + 1]; edge += 1)
          if (holds(node, edge)) visit(node, target(edge))
  }
  eachHold((_, held) => (start[held + 1] += 1))
  for (let node = 0; node < count; node += 1) start[node + 1] += start[node]
  const holders = new Int32Array(start[count])
  const filled = start.slice()
  eachHold((node, held) => (holders[filled[held]++] = node))
  const owner = new Int32Array(count).fill(-1)
  owner[0] = 0
  const common = (left, right) => {
    while (left !== right) {
      while (order[left] < order[right]) left = owner[left]
      while (order[right] < order[left]) right = owner[right]
    }
    return left
  }
  for (let changed = true; changed;) {
    changed = false
    for (let at = done - 2; at >= 0; at -= 1) {
      const node = post[at]
      let found = -1
      for (let each = start[node]; each < start[node + 1]; each += 1)
        if (owner[holders[each]] >= 0)
          found = found < 0 ? holders[each] : common(holders[each], found)
      if (owner[node] !== found) {
        owner[node] = found
        changed = true
      }
    }
  }
  return { owner, post, done, via }
}

function printTree(least, depth) {
  const { owner, post, done, via } = dominators()
  const size = new Float64Array(count)
  for (let node = 0; node < count; node += 1) size[node] = nodes[node * NODE + SIZE]
  const owned = new Map()
  for (let at = 0; at < done - 1; at += 1) {
    const node = post[at]
    size[owner[node]] += size[node]
    const group = owned.get(owner[node])
    if (group === undefined) owned.set(owner[node], [node])
    else group.push(node)
  }
  const kind = node => {
    const type = typeOf(node)
    if (type.includes('string')) return 'string'
    if (type === 'closure') return `function ${nameOf(node)}`
    return type === 'array' ? 'array' : (nameOf(node) || type).slice(0, 44)
  }
  const isOwn = (node, edge) => edge >= first[node] && edge < first[node + 1]
  const show = (group, level) => {
    if (level > depth) return
    const kinds = new Map()
    for (const node of group)
      for (const held of owned.get(node) ?? []) {
        const label = isOwn(node, via[held])
          ? edgeName(via[held]).replace(/\d+/g, '#').slice(0, 40)
          : '~'
        const key = `${label}<${kind(held)}>`
        const found = kinds.get(key) ?? { bytes: 0, held: [] }
        found.bytes += size[held]
        found.held.push(held)
        kinds.set(key, found)
      }
    const large = [...kinds].filter(([, each]) => each.bytes >= least)
    for (const [key, each] of large.sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 8)) {
      console.log(`${'  '.repeat(level)}${mb(each.bytes)} MB x${each.held.length} ${key}`)
      show(each.held, level + 1)
    }
  }
  console.log(`alive ${mb(size[0])} MB`)
  show([0], 1)
}

if (values.cut.length > 0) printCuts(values.cut)
else printTree(Number(values.min) * 2 ** 20, Number(values.depth))
