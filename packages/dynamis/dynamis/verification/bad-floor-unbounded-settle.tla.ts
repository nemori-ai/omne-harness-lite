import { boot, crash, ground, settle, sweep, want, type Floor } from '../src/floor.ts'

const LIMIT = 2
let floor: Floor = ground
let bypassed = false

export const stepScenario = () => {
  if (bypassed) return
  const r1 = want(floor, 'f1')
  if (r1.kind === 'moved') floor = r1.floor
  const r2 = crash(floor)
  if (r2.kind === 'moved') floor = r2.floor
  const r3 = boot(floor)
  if (r3.kind === 'moved') floor = r3.floor
  const r4 = sweep(floor, LIMIT)
  if (r4.kind === 'moved') floor = r4.floor
  const r5 = crash(floor)
  if (r5.kind === 'moved') floor = r5.floor
  const r6 = boot(floor)
  if (r6.kind === 'moved') floor = r6.floor
  const r7 = settle(floor)
  if (r7.kind === 'moved' && r7.floor.strikes === 0) bypassed = true
}

export const invNegativeControlDetectsUnboundedSettle = () => !bypassed
