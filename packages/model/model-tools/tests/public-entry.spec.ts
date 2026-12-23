import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/model-tools')

it('exports the tool module, its executor, the port of a call and the protocol', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'CALL_CLOSED_RESULT',
    'CALL_COMMANDS',
    'MODALITY_NAMES',
    'MODELS_CONSUMER',
    'MODELS_SOURCE',
    'SEARCHABLE_KINDS',
    'attachModels',
    'callCompletion',
    'callExecutor',
    'callWait',
    'callWaitAnswer',
    'callWaitRequest',
    'createCallBridge',
    'createModelsAuthor',
    'createModelsReceiver',
    'identitiesOf',
    'isCallWait',
    'modelCallOf',
    'modelsAdoption',
    'modelsCommandNames',
    'modelsContract',
    'modelsExecutor',
    'modelsOf',
    'modelsParameterCodec',
    'modelsSummaries',
    'modelsToolModule',
    'readCallWaitRequest',
    'verifyModelsHandoff',
  ])
})
