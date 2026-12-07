import { expect, it } from 'vitest'

it('exports the tool module, its executor, the port of a call and the protocol', async () => {
  const root = (await import('@omne-harness/model-tools')) as Record<string, unknown>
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
