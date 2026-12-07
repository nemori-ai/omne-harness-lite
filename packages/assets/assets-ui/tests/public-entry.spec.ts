import * as assetsUi from '@omne-harness/assets-ui'
import { expect, it } from 'vitest'

it('the public entry exports the assets page, the settings page and the governance model only', () => {
  expect(Object.keys(assetsUi).sort()).toEqual(['AssetsPage', 'SettingsPage', 'createGovernance'])
})
