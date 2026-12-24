import { Context, type Plugin } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { externalsUp } from '../src/external-standing.ts'

const ADMITTED = { kind: 'admitted' } as const

it('has every external row up only once each is active: not one that waits, broke or was refused', async () => {
  const root = new Context()
  const mount = (plugin: Plugin.Object) => {
    const fiber = root.plugin(plugin)
    fiber.then(undefined, () => undefined)
    return { fiber }
  }
  const good = mount({ name: 'good', apply: () => undefined })
  const waits = mount({ name: 'waits', inject: ['late.service'], apply: () => undefined })
  const broke = mount({
    name: 'broke',
    apply() {
      throw new Error('the external row broke')
    },
  })
  await good.fiber
  await broke.fiber.await().catch(() => undefined)

  expect(externalsUp([], [])).toBe(true)
  expect(externalsUp([ADMITTED], [good])).toBe(true)
  expect(externalsUp([ADMITTED, ADMITTED], [good, waits])).toBe(false)
  expect(externalsUp([ADMITTED, ADMITTED], [good, broke])).toBe(false)
  expect(externalsUp([ADMITTED, { kind: 'refused' }], [good])).toBe(false)
  root.provide('late.service', true)
  await waits.fiber
  expect(externalsUp([ADMITTED, ADMITTED], [good, waits])).toBe(true)
  // The operator took the row away: it was admitted once and is mounted no more.
  expect(externalsUp([ADMITTED, ADMITTED], [good])).toBe(true)
  await root.fiber.dispose()
})
