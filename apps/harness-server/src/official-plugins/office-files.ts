import { officeFiles as plugin } from '@omne-harness/office-files-plugin/cordis'
import { runTimeOf } from '../entry/time.ts'

export const officeFiles = plugin({ time: runTimeOf })
