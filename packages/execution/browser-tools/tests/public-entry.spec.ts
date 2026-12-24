import { expect, it } from 'vitest'

it('the root entry exports the Browser tool, its executors and the official browser-use Skill', async () => {
  const root = (await import('@omne-harness/browser-tools')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      'BROWSER_RETURN_AFTER',
      'BROWSER_RETURN_AFTER_DEFAULT',
      'BROWSER_SHARED_LOGIN',
      'HANDED_BACK',
      'OFFICIAL_SKILLS',
      'attachBrowserHandoff',
      'attachBrowserKeeping',
      'attachBrowserReleaseSource',
      'browserHandoffOf',
      'browserKeepingOf',
      'browserSettings',
      'browserToolModule',
      'createBrowserAuthor',
      'returnAfterMsOf',
    ].sort(),
  )
})
