import { expect, it } from 'vitest'

it('the entry gives one thing: how an official plugin is defined', async () => {
  const cordis = await import('@omne-harness/plugin-official/cordis')
  expect(Object.keys(cordis)).toEqual(['officialPlugin'])
})
