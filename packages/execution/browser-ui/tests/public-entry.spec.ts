import { expect, it } from 'vitest'

it('the root entry exports the watch, what a session shows and the two views, and the Cordis entry the module', async () => {
  const root = (await import('@omne-harness/browser-ui')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['BrowserWatch', 'Looks', 'SessionBrowser', 'TabCard'])
  const cordis = (await import('@omne-harness/browser-ui/cordis')) as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'BROWSER_IN_SESSION',
    'BROWSER_TAB_KIND',
    'BROWSER_TAB_ORDER',
    'browserParts',
    'createBrowserUiModule',
  ])
})
