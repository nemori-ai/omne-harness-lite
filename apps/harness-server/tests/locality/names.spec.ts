// @module-tag source-text
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const SOURCE = join(import.meta.dirname, '../../src')
const sources = readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
  .filter(file => file.endsWith('.ts'))
  .map(file => ({ file, text: readFileSync(join(SOURCE, file), 'utf8') }))

const twice = (pattern: RegExp): string[] => {
  const named = sources.flatMap(({ text }) => [...text.matchAll(pattern)].map(([, name]) => name!))
  expect(named.length).toBeGreaterThan(5)
  return named.filter((name, at) => named.indexOf(name) !== at)
}

// One that comes second under a name stands by without a word, so two rows of one name would leave one of them idle.
it('no two topics between the processes, and no two jobs of a tenant, have one name', () => {
  expect(twice(/\b[A-Z_]+_TOPIC = '([^']+)'/gu)).toEqual([])
  expect(twice(/\blocality\.job\('([^']+)'/gu)).toEqual([])
})
