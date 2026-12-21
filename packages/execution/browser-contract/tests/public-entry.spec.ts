import { expect, it } from 'vitest'

it('the root entry exports the browser facility, its sign-in rules and the password mask', async () => {
  const root = (await import('@omne-harness/browser-contract')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    ['PASSWORD_MASK', 'browserFacility', 'isSignInSubmit', 'signInFieldOf'].sort(),
  )
})

it('the testing entry exports the scripted browser, its site and the conformance suite', async () => {
  const testing = (await import('@omne-harness/browser-contract/testing')) as Record<
    string,
    unknown
  >
  expect(Object.keys(testing).sort()).toEqual(
    [
      'BROWSER_TEST_SITE',
      'NotApplicable',
      'SCRIPTED_SITE_ORIGIN',
      'browserFacilityConformance',
      'browserTestPage',
      'createScriptedBrowserFacility',
      'runConformanceCase',
    ].sort(),
  )
})
