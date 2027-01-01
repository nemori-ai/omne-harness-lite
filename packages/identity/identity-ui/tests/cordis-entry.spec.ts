import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/identity-ui/cordis')

it('Cordis 入口给出界面模块、部位、账号偏好与绑定的口', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'accountPreferencesKey',
    'boundAccountsKey',
    'identityParts',
    'identityUiModule',
  ])
  expect(cordis['identityUiModule']).toMatchObject({ name: 'identity-ui' })
  expect(cordis['accountPreferencesKey']).toBe('identity.account-preferences')
  expect(cordis['boundAccountsKey']).toBe('identity.bound-accounts')
})
