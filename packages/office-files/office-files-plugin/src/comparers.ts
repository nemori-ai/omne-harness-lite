import type { Compared, Difference, Notice } from '@omne-harness/office-files'
import type { createOfficeComparer } from '@omne-harness/office-files-engine'
import type {
  FileComparer,
  FileComparison,
  FileDifference,
} from '@omne-harness/tool-contract/provider'

const EXCEL = 'Sheet1!B2:D5 for cells, Sheet1!7:9 for rows, Sheet1 for a whole sheet'
const WORD =
  '付款 › 第 2 段 for a paragraph, 付款 › 表 1!B2 for a cell, 付款 for all under that heading'
const SLIDES = '第 3 张 › 标题 1 for a shape, 第 3 张 for a whole slide'

/** The extensions of Office files, and how a place in each is written. */
export const OFFICE_EXTENSIONS = Object.entries({
  xlsx: EXCEL,
  xlsm: EXCEL,
  docx: WORD,
  docm: WORD,
  pptx: SLIDES,
  pptm: SLIDES,
})

const HOW: Readonly<Record<Difference['how'], (what: string) => string>> = {
  gone: what => `${what} gone`,
  new: what => `${what} added`,
  content: what => `${what} changed`,
  looks: what => `looks of the ${what} changed`,
  'left-behind': what => `${what} still points where things were before rows or columns moved`,
}
const NOTICES: Readonly<Record<Notice['what'], string>> = {
  'not-calculated':
    'formulas without a value, which a program that does not calculate shows as empty',
  'maybe-old': 'values that may be old, for what they are made from changed',
  'by-itself': 'values that changed though nothing they are made from did',
  'signature-lost': 'the signature of the base does not hold for this file',
  'broken-before': 'what was broken in the base already',
}
const UNMADE: Readonly<Record<Extract<Compared, { kind: 'not-compared' }>['why'], string>> = {
  encrypted: 'it is locked with a password',
  'too-large': 'it holds more than is compared',
  'base-unreadable': 'the base cannot be read',
  'other-kind': 'the base is a file of another kind',
}

/** Places named in one notice. */
const PLACES = 10
function noticed({ what, at }: Notice): string {
  if (at.length === 0) return NOTICES[what]
  const rest = at.length - PLACES
  return `${NOTICES[what]}: ${at.slice(0, PLACES).join(', ')}${rest > 0 ? ` and ${String(rest)} more` : ''}`
}
const placeOf = ({ at, what, how }: Difference): string =>
  how === 'content' ? at : `${at} (${HOW[how](what)})`
const differenceOf = ({ at, what, how }: Difference): FileDifference => ({
  at,
  says: HOW[how](what),
  mayBeMeant: how !== 'left-behind' && what !== 'macros',
})

/** What was found, as the tool that hands the file over takes it. */
export function comparisonOf(compared: Compared | 'failed'): FileComparison {
  if (compared === 'failed')
    return { kind: 'not-compared', why: 'the comparison broke or took too long' }
  switch (compared.kind) {
    case 'within':
    case 'beyond': {
      const { followed, unknown } = compared
      const found = {
        changed: [...new Set(compared.changed.map(placeOf))],
        followed,
        notices: compared.notices.map(noticed),
        unknown,
      }
      return compared.kind === 'within'
        ? { kind: 'within', ...found }
        : { kind: 'beyond', ...found, beyond: compared.beyond.map(differenceOf) }
    }
    case 'same':
      return { kind: 'same' }
    case 'broken':
      return compared
    case 'needs-base':
      return {
        kind: 'needs-base',
        because: `its own record says it was made ${compared.created} and saved ${String(compared.revision)} times`,
      }
    case 'new':
      return {
        kind: 'new',
        ...(compared.created === undefined ? {} : { created: compared.created }),
      }
    case 'not-compared':
      return { kind: 'not-compared', why: UNMADE[compared.why] }
  }
}

/** How the files of one extension are compared. */
export const officeFileComparer = (
  [extension, meant]: readonly [string, string],
  maxBytes: number,
  comparer: Pick<ReturnType<typeof createOfficeComparer>, 'compare'>,
): FileComparer => ({
  extension,
  maxBytes,
  meant,
  compare: async ({ signal, ...input }) => comparisonOf(await comparer.compare(input, signal)),
})
