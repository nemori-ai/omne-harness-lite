import { serviceKey } from '@omne-harness/shell-contract'
import type { GeneralValues } from './model/general-values.ts'

export const generalValuesKey = serviceKey<GeneralValues>('assets.general-values')
