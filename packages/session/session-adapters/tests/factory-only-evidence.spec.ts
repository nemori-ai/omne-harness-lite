import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src')
const FACTORY = resolve(SRC, 'testing/factory.ts')

const writtenIn = (text: string): Set<string> =>
  new Set(
    [
      ...text.matchAll(/agent\.(\w+)\.(?:set|delete|clear)\(/gu),
      ...text.matchAll(/agent\.(\w+) = /gu),
    ].map(match => match[1]!),
  )

/** The maps of the root only the factory writes, each with the given sources that read it. */
function factoryOnly(
  factory: string,
  others: ReadonlyMap<string, string>,
): Record<string, string[]> {
  const filled = new Set([...others.values()].flatMap(text => [...writtenIn(text)]))
  const found: Record<string, string[]> = {}
  for (const name of [...writtenIn(factory)].filter(item => !filled.has(item)).sort()) {
    const reads = new RegExp(`agent\\.${name}\\b`, 'u')
    found[name] = [...others].flatMap(([path, text]) => (reads.test(text) ? [path] : [])).sort()
  }
  return found
}

// Every source the production adapter loads: `cordis/` and whatever it imports, the factory left out.
function productionSources(): Map<string, string> {
  const sources = new Map<string, string>()
  const queue = readdirSync(resolve(SRC, 'cordis')).map(name => resolve(SRC, 'cordis', name))
  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    const name = path.slice(SRC.length + 1)
    if (path === FACTORY || sources.has(name) || !path.endsWith('.ts') || !existsSync(path))
      continue
    const text = readFileSync(path, 'utf8')
    sources.set(name, text)
    for (const [, target] of text.matchAll(/from '(\.[^']+)'/gu))
      queue.push(resolve(dirname(path), target!))
  }
  return sources
}

it('finds a map only the factory writes and a production source reads (negative control)', () => {
  const others = new Map([
    ['testing/control.ts', 'root.agent.callSettlements.get(id); root.agent.controls.set(k, v)'],
  ])
  const factory = 'root.agent.callSettlements.set(id, []); root.agent.controls.set(k, v)'
  expect(factoryOnly(factory, others)).toEqual({ callSettlements: ['testing/control.ts'] })
})

it('no evidence a production source reads is written by the testing factory alone', () => {
  // The three below are read by `history`, the read of the factory's own transactions; production does not call it.
  expect(factoryOnly(readFileSync(FACTORY, 'utf8'), productionSources())).toEqual({
    batches: ['testing/history.ts'],
    inputBatches: ['testing/history.ts'],
    originalByOperation: [],
    originals: ['testing/history.ts', 'testing/root.ts'],
  })
})
