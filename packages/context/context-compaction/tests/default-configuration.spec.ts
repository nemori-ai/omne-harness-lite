import { expect, it } from 'vitest'
import {
  DEFAULT_COMPACTION_CONFIGURATION,
  isDefaultCompactionConfiguration,
} from '../src/default-configuration.ts'
import { encodeFoldCheckpoint, readFoldCheckpoint } from '../src/default-state.ts'

it('ships the bounded state-folded-wz default configuration', () => {
  expect(DEFAULT_COMPACTION_CONFIGURATION).toEqual({
    trajectoryRetainPercent: 8.5,
    dialogueRetainPercent: 3.0,
    postCompactionMaxPercent: 13.8,
    mapMaxPercent: 2.0,
    receiptMaxShare: 0.14,
    handoffDistortionThreshold: 0.05,
    handoffSteps: 2000,
    statementsShare: 0.5,
    mapShare: 0.33,
    dialogueLedgerShare: 0.62,
    trajectoryLedgerShare: 0.36,
    batonLedgerShare: 0.8,
    batonChangesShare: 0.4,
    batonMapShare: 0.25,
    statementsKept: 3,
    answeredLeastTokens: 60,
    answeredMostTokens: 750,
    shownToolTokens: 1500,
    shownCallTokens: 750,
    shownUserTokens: 300,
    shownSaidTokens: 4000,
  })
  expect(Object.isFrozen(DEFAULT_COMPACTION_CONFIGURATION)).toBe(true)
  expect(isDefaultCompactionConfiguration(DEFAULT_COMPACTION_CONFIGURATION)).toBe(true)
})

it.each([
  ['negative trajectory retain', { trajectoryRetainPercent: -0.1 }],
  ['trajectory retain at the guard', { trajectoryRetainPercent: 15 }],
  ['dialogue retain above the guard', { dialogueRetainPercent: 15.1 }],
  ['zero post-compaction share', { postCompactionMaxPercent: 0 }],
  ['post-compaction share at the guard', { postCompactionMaxPercent: 15 }],
  ['negative map share', { mapMaxPercent: -1 }],
  ['map share above the guard', { mapMaxPercent: 16 }],
  ['zero receipt share', { receiptMaxShare: 0 }],
  ['receipt share above one', { receiptMaxShare: 1.01 }],
  ['zero threshold', { handoffDistortionThreshold: 0 }],
  ['threshold at one', { handoffDistortionThreshold: 1 }],
  ['zero steps', { handoffSteps: 0 }],
  ['steps that are no whole number', { handoffSteps: 1.5 }],
  ['missing steps', { handoffSteps: undefined }],
  ['non-finite retain', { trajectoryRetainPercent: Number.POSITIVE_INFINITY }],
  ['NaN threshold', { handoffDistortionThreshold: Number.NaN }],
  ['string receipt share', { receiptMaxShare: '0.14' }],
  ['missing field', { dialogueRetainPercent: undefined }],
  ['no statement kept', { statementsKept: 0 }],
  ['share above one', { batonLedgerShare: 1.01 }],
  ['a reply quoted with less than its least', { answeredMostTokens: 59 }],
  ['extra field', { summaryAttempts: 3 }],
])('rejects invalid configuration %s', (_case, patch) => {
  const configuration = { ...DEFAULT_COMPACTION_CONFIGURATION, ...patch }
  expect(isDefaultCompactionConfiguration(configuration)).toBe(false)
  expect(
    readFoldCheckpoint(JSON.stringify({ version: 2, phase: 'folded', configuration })),
  ).toMatchObject({ failure: { kind: 'invalid', field: 'execution' } })
})

it.each([null, [], 'config', 42])('rejects non-object configuration %j', value => {
  expect(isDefaultCompactionConfiguration(value)).toBe(false)
})

it('round-trips the frozen configuration checkpoint and refuses corrupted text', () => {
  const encoded = encodeFoldCheckpoint(DEFAULT_COMPACTION_CONFIGURATION)
  expect(readFoldCheckpoint(encoded)).toEqual({ ok: DEFAULT_COMPACTION_CONFIGURATION })
  expect(readFoldCheckpoint('not json')).toMatchObject({
    failure: { kind: 'invalid', field: 'execution' },
  })
  expect(
    readFoldCheckpoint(
      JSON.stringify({
        version: 1,
        phase: 'folded',
        configuration: DEFAULT_COMPACTION_CONFIGURATION,
      }),
    ),
  ).toMatchObject({ failure: { kind: 'invalid', field: 'execution' } })
  expect(
    readFoldCheckpoint(
      JSON.stringify({
        version: 2,
        phase: 'folded',
        configuration: DEFAULT_COMPACTION_CONFIGURATION,
        extra: true,
      }),
    ),
  ).toMatchObject({ failure: { kind: 'invalid', field: 'execution' } })
})
