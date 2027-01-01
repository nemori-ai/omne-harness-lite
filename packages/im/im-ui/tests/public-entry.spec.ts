import { expect, it } from 'vitest'

const root = await import('@omne-harness/im-ui')
const cordis = await import('@omne-harness/im-ui/cordis')
const protocol = await import('@omne-harness/im-ui/protocol')

it('each entry exports what the assembly and a reader of the page take, and no more', () => {
  expect(Object.keys(root as Record<string, unknown>).sort()).toEqual(['ImDriver', 'ImPage'])
  expect(Object.keys(cordis as Record<string, unknown>).sort()).toEqual([
    'IM_PAGE_ID',
    'createImUiModule',
    'imParts',
    'imTarget',
  ])
  expect(Object.keys(protocol as Record<string, unknown>)).toEqual(['imProtocol'])
})
