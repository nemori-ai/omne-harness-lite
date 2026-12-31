import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/computer-ui')
const cordisEntry = await import('@omne-harness/computer-ui/cordis')

it('the root entry gives the control, and the Cordis entry the module and the parts', () => {
  const root = rootEntry as Record<string, unknown>
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['KeepOutControl', 'SessionDesktop', 'windowsHeard'])
  expect(Object.keys(cordis).sort()).toEqual(['computerParts', 'createComputerUiModule'])
}, 60_000)
