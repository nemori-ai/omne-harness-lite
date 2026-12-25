import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/dynamis-cordis')

it('根入口的导出名固定', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'drained',
    'drop',
    'gone',
    'instanceFor',
    'leaving',
    'noSeats',
    'put',
    'ready',
    'rollout',
  ])
})
