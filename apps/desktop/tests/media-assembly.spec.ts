// @vitest-environment happy-dom
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { createMediaUiModule as Create } from '@omne-harness/media-ui/cordis'
import type { pageAssembly as Assemble } from '../src/page/assembly.tsx'
import type { OmneDesktopBridge } from '../src/shared/desktop-bridge.ts'
import type { SaveBridge } from '../src/shared/save-bridge.ts'

const given = vi.hoisted(() => ({ options: [] as Parameters<typeof Create>[0][] }))
vi.mock('@omne-harness/media-ui/cordis', async original => {
  const real = await original<typeof import('@omne-harness/media-ui/cordis')>()
  const createMediaUiModule: typeof Create = options => {
    given.options.push(options)
    return real.createMediaUiModule(options)
  }
  return { ...real, createMediaUiModule }
})

let pageAssembly: typeof Assemble
// The whole client is read from cold here; on a busy machine that alone outlasts a case.
beforeAll(async () => {
  ;({ pageAssembly } = await import('../src/page/assembly.tsx'))
}, 120_000)
afterEach(() => {
  delete window.omneDesktop
})

function lent(bridge: Partial<OmneDesktopBridge> | undefined) {
  if (bridge !== undefined) Object.assign(window, { omneDesktop: bridge })
  given.options.length = 0
  pageAssembly({ store: () => window.localStorage, viewing: false })
  expect(given.options).toHaveLength(1)
  return given.options[0]!
}

it('lends the file previews only what this desktop can do: running a page, printing, writing a file', () => {
  const webPreview = vi.fn()
  const printPreview = vi.fn()
  const save = { begin: vi.fn() } as unknown as SaveBridge
  const abilities = (options: ReturnType<typeof lent>) => [
    typeof options?.runDocument,
    options?.printDocument,
    typeof options?.saveFile,
  ]
  expect(abilities(lent(undefined))).toEqual(['undefined', undefined, 'undefined'])
  expect(abilities(lent({}))).toEqual(['undefined', undefined, 'undefined'])
  expect(abilities(lent({ webPreview }))).toEqual(['function', undefined, 'undefined'])
  delete window.omneDesktop
  expect(abilities(lent({ printPreview, save }))).toEqual(['undefined', printPreview, 'function'])
})
