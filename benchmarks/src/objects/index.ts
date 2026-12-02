import { dshOf } from './dsh.ts'
import type { Driver } from './object.ts'
import { OMNE } from './omne.ts'

const dsh = process.env['PERF_DSH_ROOT']

export const OBJECTS: readonly Driver[] = [
  OMNE,
  ...(dsh === undefined || dsh === '' ? [] : [dshOf(dsh)]),
]
