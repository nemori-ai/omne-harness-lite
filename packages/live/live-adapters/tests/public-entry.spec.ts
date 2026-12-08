import { expect, it } from 'vitest'
import { LIVE_LEG_SOURCE } from '../src/index.ts'

it('the root entry exports the handshake, the input of a leg and its source', async () => {
  const root = (await import('@omne-harness/live-adapters')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'LEG_INPUT_TEXT',
    'LIVE_LEG_SOURCE',
    'LIVE_LOOP',
    'NO_LIVE_MODEL',
    'createLegHandshake',
    'createLegInputFate',
    'createLegSessionInput',
    'legHandshake',
    'legOfHandshake',
    'loginEntryEvidence',
  ])
})

it('declares live.leg as the member in person, always waking', () => {
  expect(LIVE_LEG_SOURCE).toEqual({
    name: 'live.leg',
    label: 'Call',
    accepts: { subject: 'member' },
    wake: 'always',
  })
})
