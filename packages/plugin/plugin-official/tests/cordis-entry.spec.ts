import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/plugin-official/cordis')

it('the entry gives how an official plugin is defined, and the service its tools are put through', () => {
  const cordis = cordisEntry
  expect(Object.keys(cordis).sort()).toEqual([
    'OfficialToolsService',
    'officialPlugin',
    'officialToolsKey',
  ])
})
