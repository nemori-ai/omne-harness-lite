// @module-tag slow
// What a Run waits while messages are read by meaning: the same small Runs with it off, on, and off again.
import { createServer } from 'node:http'
import { createReadStream, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { savedTenant } from '../r9/support.ts'
import { tenantOf } from '../support/protocol-clients.ts'
import { historyOf, onReleaseTree, toolCallsThenText, type ReleaseTree } from '../support/release-tree.ts'

const LAB = '/Users/shandatn/PQW/omne-harness-lite/.worktrees/2723/tmp/2723/xl2/out/sessions.jsonl.gz'
it('is measured', { timeout: 900_000 }, async () => {
  const model = createServer((request, response) => {
    createReadStream(`/tmp/2839-plan/models/blink${request.url!}`).pipe(response)
  })
  await new Promise<void>(up => model.listen(0, '127.0.0.1', up))
  const { port } = model.address() as { port: number }
  const { LOCAL_HISTORY_MEANING } = await import('../../src/local/history-meaning-defaults.ts')
  const rowConfig = { 'session-history-meaning': { model: { ...LOCAL_HISTORY_MEANING.model, from: `http://127.0.0.1:${String(port)}/` } } }
  const texts = gunzipSync(readFileSync(LAB)).toString('utf8').split('\n').slice(0, 3000).filter(Boolean)
    .map(line => (JSON.parse(line) as { messages: { text: string }[] }).messages.map(m => m.text).join('\n\n'))
  const bulk = Array.from({ length: Number(process.env['BULK'] ?? 60) }, (_, at) => texts.slice(at * 40, at * 40 + 40).join('\n').slice(0, 200_000))
  const out: unknown[] = []
  await onReleaseTree({ script: toolCallsThenText(() => []), rowConfig }, async tree => {
    const run = async (text: string) => {
      const began = performance.now()
      const session = await tree.startSession(text)
      const accepted = performance.now() - began
      for (;;) {
        const found = await historyOf(tree, session)
        if (found.some(entry => entry.kind === 'run.terminal')) return { accepted, through: performance.now() - began }
        await new Promise(resolve => setTimeout(resolve, 10))
      }
    }
    for (const text of bulk) await run(text)
    const { session: client } = tree.clients
    const search = async () => {
      const found = await client['search-history']({ tenant: tenantOf(savedTenant(tree.home)), content: { kind: 'literals', all: ['chicken recipe'], caseSensitive: false }, closest: true, cursor: null })
      if (found.outcome !== 'succeeded') throw new Error(JSON.stringify(found))
      return found.body as { meaning?: string; hits: unknown[] }
    }
    const measure = async (label: string, n: number) => {
      const rows = []
      const cpu = process.cpuUsage()
      const began = performance.now()
      for (let at = 0; at < n; at += 1) rows.push(await run(`${label} ${String(at)}: what is the plan for today?`))
      const used = process.cpuUsage(cpu)
      const of = (key: 'accepted' | 'through') => {
        const all = rows.map(row => row[key]).sort((a, b) => a - b)
        return { p50: Math.round(all[n >> 1]!), p95: Math.round(all[Math.floor(n * 0.95)]!) }
      }
      out.push({ label, n, accepted: of('accepted'), through: of('through'), core: ((used.user + used.system) / 1000 / (performance.now() - began)).toFixed(2), standing: (await search()).meaning ?? 'all', rss: Math.round(process.memoryUsage().rss / 1e6) })
    }
    const n = Number(process.env['RUNS'] ?? 40)
    await measure('warm', 10)
    for (let turnAt = 0; turnAt < 2; turnAt += 1) {
      await turn(tree, false, turnAt)
      await measure('off', n)
      await turn(tree, true, turnAt)
      await search()
      await measure('on', n)
    }
  })
  model.close()
  writeFileSync('/tmp/2723-c/load.json', out.map(row => JSON.stringify(row)).join('\n'))
  expect(out.length).toBe(5)
})

async function turn(tree: ReleaseTree, on: boolean, at: number): Promise<void> {
  const target = { tenant: tenantOf(savedTenant(tree.home)), owner: { kind: 'independent', providerId: 'session', definitionId: 'history-search' }, item: 'by-meaning' } as const
  const { assets } = tree.clients
  const described = await assets['describe-setting'](target)
  if (described.outcome !== 'succeeded') throw new Error(JSON.stringify(described))
  const value = { kind: 'ordinary', value: { kind: 'boolean', value: on } } as const
  await assets['set-setting']({ ...target, operation: `turn-${String(on)}-${String(at)}`, expectedRevision: described.body.item.revision, value })
}
