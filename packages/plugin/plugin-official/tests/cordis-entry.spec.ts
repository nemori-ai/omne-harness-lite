import { expect, it } from 'vitest'

it('the entry gives how an official plugin is defined, and the service its tools are put through', async () => {
  const cordis = await import('@omne-harness/plugin-official/cordis')
  expect(Object.keys(cordis).sort()).toEqual([
    'OFFICIAL_TOOLS_POINT',
    'OfficialToolsService',
    'officialPlugin',
    'officialToolsKey',
  ])
})
