import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('is the shape of a file source alone: nothing runs, and nothing is imported', () => {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  )
  expect(manifest).toMatchObject({ dependencies: {} })
  expect(readFileSync(new URL('../dist/index.js', import.meta.url), 'utf8')).not.toMatch(
    /^\s*(import|export .* from)\s/m,
  )
})
