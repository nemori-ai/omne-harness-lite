import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/plugin-tools')

it('the root entry exports the tool module, its parts, the port and the revisions', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'admissionAt',
    'answerExtensionPoints',
    'askExtensionPoints',
    'attachExtensionSight',
    'createExtensionPointsAuthor',
    'createRevisions',
    'extensionPointsAdoption',
    'extensionPointsCommandNames',
    'extensionPointsContract',
    'extensionPointsExecutor',
    'extensionPointsParameterCodec',
    'extensionPointsToolModule',
    'extensionSightOf',
  ])
})
