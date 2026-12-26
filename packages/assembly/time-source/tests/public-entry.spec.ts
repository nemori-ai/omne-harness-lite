import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/time-source')
const simulatedEntry = await import('@omne-harness/time-source/simulated')

it('exports the time source, the system source and the waits at the root, and the simulated source on its own entry', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'ABORTED',
    'every',
    'rested',
    'sleep',
    'systemTime',
    'unlessAborted',
    'waitUntil',
  ])
  const simulated = simulatedEntry as Record<string, unknown>
  expect(Object.keys(simulated)).toEqual(['simulatedTime'])
  const parsed: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  )
  expect(parsed).toMatchObject({ dependencies: {}, engines: { node: '>=24' } })
})
