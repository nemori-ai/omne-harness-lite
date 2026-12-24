import { expect, it } from 'vitest'
import { LIVE_LEG_SOURCE, liveIntakeSources } from '../src/index.ts'

const rootEntry = await import('@omne-harness/live-adapters')

it('the root entry exports the handshake, the input of a leg, the entries of the input sources and their sources', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'LEG_INPUT_TEXT',
    'LIVE_INTAKE',
    'LIVE_INTAKE_NOTE',
    'LIVE_LEG_SOURCE',
    'LIVE_LOOP',
    'NO_LIVE_MODEL',
    'createIntakeSessionPort',
    'createLegHandshake',
    'createLegInputFate',
    'createLegSessionInput',
    'legHandshake',
    'legOfHandshake',
    'liveIntakeSources',
    'loginEntryEvidence',
    'stoppedText',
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

it('declares live.intake as the system component of Live, screened and waking, and its notes as never waking', () => {
  expect(liveIntakeSources('live')).toEqual([
    {
      name: 'live.intake',
      label: 'Call input source',
      accepts: { subject: 'system', component: 'live', screened: true },
      wake: 'always',
    },
    {
      name: 'live.intake-note',
      label: 'Call input source stopped',
      accepts: { subject: 'system', component: 'live', screened: false },
      wake: 'never',
    },
  ])
})
