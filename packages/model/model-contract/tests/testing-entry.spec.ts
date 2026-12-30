import { expect, it } from 'vitest'

const testingEntry = await import('@omne-harness/model-contract/testing')

it('the testing entry exports the scripted provider and transport, the misuse error, the scripted conformance subject, the three public doubles, the live double and its handshake port, and the profile and preparation doubles', () => {
  const testing = testingEntry
  expect(Object.keys(testing).sort()).toEqual([
    'ScriptedModelError',
    'createCharacterTokenizers',
    'createHandshakeDouble',
    'createLiveDouble',
    'createScriptedConformanceSubject',
    'createScriptedCredentialPort',
    'createScriptedModelProfiles',
    'createScriptedModelProvider',
    'createScriptedModelRequestPreparation',
    'createScriptedResultPusher',
    'createScriptedStreamObservation',
    'createScriptedStreamReferences',
    'createScriptedTransport',
    'ofKind',
    'resolutionOf',
  ])
})
