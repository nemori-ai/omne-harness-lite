import { otherwiseElsewhere, shutElsewhere } from './check-elsewhere.ts'
import { checkedCells } from './check-excel.ts'
import { bareCharts, otherwiseShown } from './check-looks.ts'
import { disagreeing, missingFrom, openIn, placeholdersIn, type Said } from './check-words.ts'
import { readExcel } from './excel.ts'
import { faultsOf } from './faults.ts'
import { BadPart, openPackage, type OfficePackage } from './package.ts'
import { readPowerPoint } from './powerpoint.ts'
import { TooMuchSaid } from './reading.ts'
import { slideFacts } from './slide-units.ts'
import { wordFacts } from './word-units.ts'
import { readWord } from './word.ts'
import { BadXml } from './xml.ts'
import type { PackageLimits } from './zip.ts'

export type CheckName =
  | 'opens'
  | 'opens-elsewhere'
  | 'formula-errors'
  | 'not-calculated'
  | 'numbers-among-formulas'
  | 'hidden'
  | 'outside-links'
  | 'left-to-fill'
  | 'left-open'
  | 'missing'
  | 'numbers-disagree'
  | 'bare-charts'
  | 'shown-otherwise'
/** `at` is empty for what holds of the whole file. */
export type Finding = Readonly<{ at: string; says: string }>
/** Nothing found, something found, and not looked for are three answers. */
export type Check = Readonly<{ name: CheckName; weight: 'trouble' | 'notice' }> &
  (Readonly<{ found: readonly Finding[] }> | Readonly<{ unchecked: string }>)
export type CheckInput = Readonly<{
  bytes: Uint8Array
  /** What has to stand somewhere in the file. */
  required?: readonly string[]
}>
export type Checked = Readonly<{
  kind: OfficePackage['kind'] | undefined
  checks: readonly Check[]
}>

const WEIGHTS: Readonly<Record<CheckName, Check['weight']>> = {
  opens: 'trouble',
  'opens-elsewhere': 'trouble',
  'formula-errors': 'trouble',
  'not-calculated': 'trouble',
  'numbers-among-formulas': 'notice',
  hidden: 'notice',
  'outside-links': 'trouble',
  'left-to-fill': 'trouble',
  'left-open': 'notice',
  missing: 'trouble',
  'numbers-disagree': 'notice',
  'bare-charts': 'notice',
  'shown-otherwise': 'notice',
}
const NAMES = Object.keys(WEIGHTS) as readonly CheckName[]
type Answers = Partial<Record<CheckName, readonly Finding[] | string>>

function listed(kind: Checked['kind'], answers: Answers, otherwise: string): Checked {
  return {
    kind,
    checks: NAMES.map((name): Check => {
      const answer = answers[name] ?? otherwise
      const weight = WEIGHTS[name]
      return typeof answer === 'string'
        ? { name, weight, unchecked: answer }
        : { name, weight, found: answer }
    }),
  }
}

const READERS = { word: readWord, excel: readExcel, powerpoint: readPowerPoint } as const
function saidIn(pack: OfficePackage): readonly Said[] {
  const strands = pack.kind === 'word' ? wordFacts(pack).strands : slideFacts(pack).slides
  return strands.flatMap(({ units }) => units.map(({ at, words }) => ({ at, text: words })))
}

function checksOf(pack: OfficePackage, required: readonly string[], room: number): Answers {
  const reading = READERS[pack.kind](pack, room)
  const cells = pack.kind === 'excel' ? checkedCells(pack) : undefined
  const said = cells?.said ?? saidIn(pack)
  return {
    ...(cells !== undefined && {
      'formula-errors': cells.errors,
      'not-calculated': cells.uncounted,
      'numbers-among-formulas': cells.among,
      hidden: cells.hidden,
      'outside-links': cells.outside,
    }),
    'left-to-fill': placeholdersIn(said),
    'left-open': openIn(said),
    missing:
      required.length === 0 ? 'nobody said what has to be there' : missingFrom(said, required),
    'numbers-disagree': disagreeing(said),
    'bare-charts': bareCharts(pack, reading),
    'opens-elsewhere': shutElsewhere(pack),
    'shown-otherwise': [
      ...otherwiseShown(pack, cells?.functions ?? new Map()),
      ...otherwiseElsewhere(pack, cells?.sheets ?? [], reading),
    ],
  }
}

const UNREADABLE = { encrypted: 'it is locked with a password', 'too-large': 'it is too large' }

/** What is wrong with a file, each thing looked for with an answer of its own. */
export function checkOffice(
  { bytes, required = [] }: CheckInput,
  limits: PackageLimits & Readonly<{ saidCharacters: number }>,
): Checked {
  const shut = (kind: Checked['kind'], faults: readonly string[]) =>
    listed(kind, { opens: faults.map(says => ({ at: '', says })) }, 'the file cannot be opened')
  let kind: Checked['kind']
  try {
    const pack = openPackage(bytes, limits)
    if (pack === 'damaged') return shut(undefined, ['it is no whole package'])
    if (typeof pack === 'string') return listed(undefined, {}, UNREADABLE[pack])
    kind = pack.kind
    const faults = faultsOf(pack)
    if (faults.length > 0) return shut(kind, faults)
    const answers = checksOf(pack, required, limits.saidCharacters)
    return listed(kind, { opens: [], ...answers }, `only looked for in an Excel file`)
  } catch (error) {
    if (error instanceof BadXml || error instanceof BadPart) return shut(kind, [error.message])
    if (error instanceof TooMuchSaid) return listed(kind, { opens: [] }, UNREADABLE['too-large'])
    throw error
  }
}
