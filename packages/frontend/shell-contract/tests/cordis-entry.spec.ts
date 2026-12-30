import { expect, it } from 'vitest'
import { ShellService } from '@omne-harness/shell-contract/cordis'

const cordisEntry = await import('@omne-harness/shell-contract/cordis')

it('exports the shell service, its key and the module helper', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual(['ShellService', 'defineUiModule', 'shellKey'])
  expect(ShellService.provide).toBe('shell')
  expect(cordis['shellKey']).toBe('shell')
})
