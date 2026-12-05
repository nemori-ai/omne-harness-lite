import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeLoopDefinition } from '@omne-harness/agent-contract'
import { readBodyText } from '@omne-harness/assets'

const ROOT = new URL('../examples/loops/', import.meta.url).pathname

/** Every example under the root: a directory with a LOOP.md and a loop.json, and the ones one level down. */
function examples(): string[] {
  const found: string[] = []
  const walk = (dir: string, depth: number) => {
    if (existsSync(join(dir, 'loop.json'))) found.push(dir)
    if (depth === 0) return
    for (const entry of readdirSync(dir, { withFileTypes: true }))
      if (entry.isDirectory()) walk(join(dir, entry.name), depth - 1)
  }
  for (const entry of readdirSync(ROOT, { withFileTypes: true }))
    if (entry.isDirectory()) walk(join(ROOT, entry.name), 1)
  return found
}

function bodyOf(dir: string) {
  const head = /^---\n([\s\S]*?)\n---/u.exec(readFileSync(join(dir, 'LOOP.md'), 'utf8'))?.[1] ?? ''
  const field = (name: string) => new RegExp(`^${name}: (.+)$`, 'mu').exec(head)?.[1]
  const graph = JSON.parse(readFileSync(join(dir, 'loop.json'), 'utf8')) as unknown
  return { name: field('name'), summary: field('summary'), graph, points: [] }
}

/** The body as the asset store reads it. */
function stored(dir: string) {
  const limits = {
    maxBytes: 1 << 20,
    maxDepth: 32,
    maxItems: 4096,
    maxMembers: 256,
    maxStringLength: 1 << 17,
    maxNumberLength: 32,
  }
  const read = readBodyText(JSON.stringify(bodyOf(dir)), limits)
  if (read.kind !== 'ok') throw new Error(`${dir} is not a body`)
  return read.value
}

describe('the official examples of the loop definition category', () => {
  it('holds each as a whole loop definition that passes its check', () => {
    const dirs = examples()
    expect(dirs.length).toBeGreaterThanOrEqual(3)
    for (const dir of dirs) expect(decodeLoopDefinition(stored(dir)), dir).toMatchObject({ ok: {} })
  })

  it('answers a call at the front: opens it, says into it, and listens to the call, the background and other agents (C216)', () => {
    const { graph } = bodyOf(join(ROOT, 'live-front'))
    const nodes = Object.values(
      (graph as { nodes: Record<string, { kind: string; wait?: unknown }> }).nodes,
    )
    const kinds = new Set(nodes.map(node => node.kind))
    for (const kind of ['live_open', 'live_say', 'agent', 'map', 'choice'])
      expect(kinds).toContain(kind)
    expect(nodes.map(node => node.wait).filter(Array.isArray)).toContainEqual([
      'session.live-call',
      'session.background-outcome',
      'dispatch.message',
    ])
  })
})
