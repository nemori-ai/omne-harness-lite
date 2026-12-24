import type { EnvironmentFacilities } from '@omne-harness/execution-environment-contract'
import { expectTypeOf, test } from 'vitest'
import type { DesktopFacility } from '../src/index.ts'

test('the facility stands under its key, and one operation of it alone does anything in a window', () => {
  expectTypeOf<EnvironmentFacilities['desktop']>().toEqualTypeOf<DesktopFacility<unknown>>()
  expectTypeOf<keyof DesktopFacility<unknown>>().toEqualTypeOf<
    'apps' | 'open' | 'find' | 'read' | 'shot' | 'act' | 'stop' | 'guide' | 'done'
  >()
})
