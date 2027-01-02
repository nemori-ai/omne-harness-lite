import { expect, it } from 'vitest'

it('the public entry exports the reading of the logs, the words and the origins', async () => {
  const root = (await import('@omne-harness/guardian-session')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'LOG_KINDS',
    'createOrigins',
    'createSaid',
    'createSessionLogs',
    'pathsWritten',
    'remadeIn',
  ])
})
