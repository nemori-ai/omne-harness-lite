import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/file-kind')

it('exports the five questions about a file and what is text by its name alone', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'PLAIN_TEXT',
    'extensionOf',
    'kindOf',
    'labelOf',
    'languageOf',
    'storedTypeOf',
  ])
})

it('declares no dependency and builds an artifact that imports nothing', () => {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  )
  expect(manifest).toMatchObject({ dependencies: {} })
  expect(readFileSync(new URL('../dist/index.js', import.meta.url), 'utf8')).not.toMatch(
    /^\s*import\s/m,
  )
})
