import { expect, it } from 'vitest'

it('the root entry gives the control, and the Cordis entry the module and the parts', async () => {
  const root = (await import('@omne-harness/computer-ui')) as Record<string, unknown>
  const cordis = (await import('@omne-harness/computer-ui/cordis')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['KeepOutControl', 'SessionDesktop', 'windowsHeard'])
  expect(Object.keys(cordis).sort()).toEqual(['computerParts', 'createComputerUiModule'])
}, 60_000)
