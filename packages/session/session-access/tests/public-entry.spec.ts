import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-access')
const cordisEntry = await import('@omne-harness/session-access/cordis')

it('the root entry exports the contribution and the journal file, the Cordis entry the plugin', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'MEMBER_INPUT_SOURCE',
    'createSessionContribution',
    'openRequestJournal',
    'readDeliveredFiles',
    'sessionIdentity',
  ])
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createSessionAccessPlugin'])
})
