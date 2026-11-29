import { describe, expect, it } from 'vitest'
import { rowDeclarationOf } from '../../../src/row.ts'
import {
  pageBundleAccessRow,
  pageBundleAccessRowConfig,
  SHIPPED_PAGE_BUNDLES,
} from '../../../src/rows/page-bundle-access/index.ts'
import { rowManifests } from '../../../src/s0/stubs.ts'

describe('the page-bundle-access row', () => {
  it('is a real row that provides nothing and injects only the access registry', () => {
    const declared = rowDeclarationOf(pageBundleAccessRow)
    expect(declared).toMatchObject({ row: 'page-bundle-access', implementation: 'real' })
    expect(declared?.manifest).toMatchObject({
      provides: [],
      injects: ['accessRegistry'],
      sameProviderGroup: null,
    })
    expect(rowManifests.get(declared!.row)?.injects).toEqual(['s0.accessRegistry'])
  })

  it('supplies from the page-bundles directory beside the release config, and from the absolute directories the operator names', () => {
    expect(SHIPPED_PAGE_BUNDLES.endsWith('/apps/harness-server/page-bundles')).toBe(true)
    expect(pageBundleAccessRowConfig.parse({})).toEqual({ pageBundleDirectories: [] })
    expect(
      pageBundleAccessRowConfig.parse({ pageBundleDirectories: ['/srv/page-bundles'] }),
    ).toEqual({
      pageBundleDirectories: ['/srv/page-bundles'],
    })
    expect(
      pageBundleAccessRowConfig.safeParse({ pageBundleDirectories: ['page-bundles'] }).success,
    ).toBe(false)
    expect(pageBundleAccessRowConfig.safeParse({ other: 1 }).success).toBe(false)
  })
})
