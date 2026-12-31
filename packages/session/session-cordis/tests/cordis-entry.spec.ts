import { expect, it } from 'vitest'

const cordisEntry = await import('../src/cordis.ts')
const publishedEntry = await import('@omne-harness/session-cordis/cordis')

it('the cordis entry exports the plugin, its measured-plugin factory and the commit notifier, and nothing else', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual([
    'SessionProvider',
    'createSessionProviderPlugin',
    'createSessionCommitNotifier',
    'createSessionSearchPlugin',
  ])
})

it('the published cordis entry has the same exports as the source entry', () => {
  const published = publishedEntry as Record<string, unknown>
  expect(Object.keys(published)).toEqual([
    'SessionProvider',
    'createSessionProviderPlugin',
    'createSessionCommitNotifier',
    'createSessionSearchPlugin',
  ])
})
