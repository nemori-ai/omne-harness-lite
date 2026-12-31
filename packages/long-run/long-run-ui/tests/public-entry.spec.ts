import { expect, it } from 'vitest'

const root = await import('@omne-harness/long-run-ui')
const cordis = await import('@omne-harness/long-run-ui/cordis')
const protocol = await import('@omne-harness/long-run-ui/protocol')

it('each entry exports what the assembly and a reader of the page take, and no more', () => {
  expect(Object.keys(root as Record<string, unknown>).sort()).toEqual([
    'LineDriver',
    'LongRunPanel',
  ])
  expect(Object.keys(cordis as Record<string, unknown>).sort()).toEqual([
    'LONG_RUN_TAB',
    'createLongRunUiModule',
    'longRunParts',
    'longRunStandingKey',
  ])
  expect(Object.keys(protocol as Record<string, unknown>)).toEqual(['longRunProtocol'])
})
