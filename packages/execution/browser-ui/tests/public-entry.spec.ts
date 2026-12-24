import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/browser-ui')
const cordisEntry = await import('@omne-harness/browser-ui/cordis')

it('the root entry exports the watch, what a session shows and the two views, and the Cordis entry the module', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['BrowserWatch', 'Looks', 'SessionBrowser', 'TabCard'])
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'BROWSER_IN_SESSION',
    'BROWSER_TAB_KIND',
    'BROWSER_TAB_ORDER',
    'browserParts',
    'createBrowserUiModule',
  ])
})
