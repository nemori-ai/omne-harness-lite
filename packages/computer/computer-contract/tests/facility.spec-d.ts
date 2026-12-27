import type { EnvironmentFacilities } from '@omne-harness/execution-environment-contract'
import { expectTypeOf, test } from 'vitest'
import type { ActStep, DesktopFacility } from '../src/index.ts'

test('the facility stands under its key, and one operation of it alone acts in a window', () => {
  expectTypeOf<EnvironmentFacilities['desktop']>().toEqualTypeOf<DesktopFacility<unknown>>()
  expectTypeOf<keyof DesktopFacility<unknown>>().toEqualTypeOf<
    | 'apps'
    | 'open'
    | 'find'
    | 'read'
    | 'shot'
    | 'act'
    | 'give'
    | 'takeBack'
    | 'stop'
    | 'guide'
    | 'done'
  >()
})

test('no step takes the front, the pointer or the menu of the person', () => {
  expectTypeOf<ActStep['do']>().toEqualTypeOf<
    | 'click'
    | 'fill'
    | 'press'
    | 'pick'
    | 'set'
    | 'select'
    | 'menu'
    | 'scroll'
    | 'action'
    | 'window'
    | 'hover'
    | 'drag'
    | 'wait'
  >()
  // @ts-expect-error there is no way to put a window in front
  const front: ActStep = { do: 'window', to: 'front' }
  // @ts-expect-error nor to bring up what opens under the right button
  const right: ActStep = { do: 'click', on: 'a', times: 1, held: [], button: 'right' }
  return [front, right]
})
