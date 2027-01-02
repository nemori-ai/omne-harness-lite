import { readExcel } from './excel.ts'
import { BadPart, openPackage, type OfficePackage } from './package.ts'
import { readPowerPoint } from './powerpoint.ts'
import { TooMuchSaid, type Reading } from './reading.ts'
import { readWord } from './word.ts'
import { BadXml } from './xml.ts'
import type { PackageLimits, Unreadable } from './zip.ts'

export { checkOffice } from './check.ts'
export type { Check, CheckInput, Checked, CheckName, Finding } from './check.ts'
export { checkedText } from './check-text.ts'
export { compareOffice } from './compare.ts'
export type { Compared, CompareInput } from './compare.ts'
export type { Comparison, Difference, Notice } from './difference.ts'
export { editOffice } from './edit.ts'
export type { Edit, Edited, EditRefusal, Refused } from './edit.ts'
export { withCounted, withoutMacros } from './recount.ts'
export type { Counted, CountInput } from './recount.ts'
export { layoutFaults } from './layout-faults.ts'
export type { LaidPage, LayoutFaults, Run } from './layout-faults.ts'
export type { OfficeKind } from './package.ts'
export { pageOf, readingText, written } from './reading.ts'
export type { Line, Page, Reading, Section, Unread } from './reading.ts'
export type { PackageLimits, Unreadable } from './zip.ts'

export type ReadLimits = PackageLimits &
  Readonly<{
    /** Characters a file may say in all. A small file can name one long text from every cell. */
    saidCharacters: number
  }>

const READERS: Readonly<
  Record<OfficePackage['kind'], (pack: OfficePackage, room: number) => Reading>
> = { word: readWord, excel: readExcel, powerpoint: readPowerPoint }

/** All that a Word, Excel or PowerPoint file says, each line with its place, or why it cannot be read. */
export function readOffice(bytes: Uint8Array, limits: ReadLimits): Reading | Unreadable {
  try {
    const pack = openPackage(bytes, limits)
    return typeof pack === 'string' ? pack : READERS[pack.kind](pack, limits.saidCharacters)
  } catch (error) {
    if (error instanceof BadXml || error instanceof BadPart) return 'damaged'
    if (error instanceof TooMuchSaid) return 'too-large'
    throw error
  }
}
