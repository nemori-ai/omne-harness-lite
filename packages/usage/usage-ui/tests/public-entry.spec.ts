import { expect, it } from 'vitest'

const rootEntry = await import('../src/index.ts')

it('the root entry exports the layout model, the range choices and Present, nothing of Cordis', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      'POSITIONS',
      'Present',
      'RANGES',
      'RANGE_LABELS',
      'SHAPES',
      'USAGE_LAYOUTS_KEY',
      'WIDTHS',
      'addTo',
      'arrange',
      'layoutOf',
      'layoutsOf',
      'moveAt',
      'pick',
      'presentAt',
      'removeAt',
      'resizeAt',
      'storedLayouts',
      'windowOf',
    ].sort(),
  )
})
