import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/execution-environment-cordis-contract')
const nodeFsPromisesEntry = await import('node:fs/promises')

it('keeps the root entry free of runtime values', () => {
  const root: Record<string, unknown> = rootEntry
  expect(Object.keys(root)).toEqual([])
})

it('keeps source and built entry imports inside the definition boundary', async () => {
  const { readFile } = nodeFsPromisesEntry
  for (const name of ['index.ts', 'cordis.ts']) {
    const source = await readFile(new URL('../src/' + name, import.meta.url), 'utf8')
    expect(source).not.toMatch(/['"]@omne-harness\/execution-environment(?:-host-local)?['"]/)
    if (name === 'index.ts') expect(source).not.toContain('@deepseek-ai/cordis')
  }
  const built = await readFile(new URL('../dist/index.js', import.meta.url), 'utf8')
  expect(built).not.toMatch(/\bimport\b/)
})
