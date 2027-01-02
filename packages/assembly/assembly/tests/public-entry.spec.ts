import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/assembly')

it('exports the close protocol and the pure parts of the process-level assembly', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'LeaseId',
    'admitCall',
    'beginSupervision',
    'createCloseProtocol',
    'declareRow',
    'edgesOf',
    'finishCall',
    'generationFell',
    'judgeStamp',
    'needsOf',
    'noGenerations',
    'noVersions',
    'parsePointer',
    'parseStamp',
    'planChange',
    'prepareGeneration',
    'promoteGeneration',
    'standbyFailed',
    'standingOfVersion',
    'startsAfter',
    'stateOfGeneration',
    'stepVersions',
    'stopsAfter',
    'supervise',
    'superviseRow',
    'wayOf',
    'withAsked',
  ])
})
