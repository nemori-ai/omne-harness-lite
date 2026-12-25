import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/operation-result')

it('exports exactly the five operation-result functions from the root', () => {
  const root = rootEntry
  expect(Object.keys(root).sort()).toEqual(['ack', 'fail', 'failureWords', 'isSuccess', 'succeed'])
})

it('declares no dependencies and generates root files that do not mention cordis', () => {
  const parsed: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  )
  expect(parsed).toMatchObject({ dependencies: {} })
  expect(Object.keys((parsed as { dependencies: object }).dependencies)).toEqual([])
  expect(Object.keys((parsed as { exports: object }).exports)).toEqual(['.'])

  const indexJs = readFileSync(new URL('../dist/index.js', import.meta.url), 'utf8')
  const indexDts = readFileSync(new URL('../dist/index.d.ts', import.meta.url), 'utf8')
  for (const source of [indexJs, indexDts]) {
    expect(source.includes('@deepseek-ai/cordis')).toBe(false)
  }
})
