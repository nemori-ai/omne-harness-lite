// Changes single places of a Word, Excel or PowerPoint file, or says what is wrong in one. Every part that is not named keeps its bytes.
// node office.mjs edit <file> <new file> <changes.json>
// node office.mjs check <file> [what has to stand in it …]
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  checkedText,
  checkOffice,
  editOffice,
  type Edit,
  type EditRefusal,
} from '@omne-harness/office-files'

const LIMITS = { entries: 10_000, expandedBytes: 256 * 1024 * 1024, saidCharacters: 20_000_000 }
const WHY: Readonly<Record<EditRefusal, string>> = {
  'not-found': 'there is no such place, or the words in "from" are not in it',
  'more-than-once': 'the words in "from" stand there more than once: give more of the sentence',
  twice: 'two changes touch the same place',
  'not-writable': 'such content cannot stand there; a text has no line break',
  'part-of-more': 'one formula fills it together with other cells',
  'inside-merged': 'another cell covers it: change the first cell of the merged ones',
  'table-header': 'it is the heading of a table, which is kept in a second place too',
  'other-kind': '"value" and "formula" are for Excel, "from" and "to" for Word and PowerPoint',
}
const UNREAD = {
  encrypted: 'it is locked with a password',
  damaged: 'it is no whole office file',
  'too-large': 'it is too large',
}
const SHAPES =
  'a change is {"at","value"}, {"at","formula"} or {"at","from","to"}, and the file holds a list of them'

class Usage extends Error {}

function editOf(given: unknown): Edit {
  const { at, value, formula, from, to } = Object(given) as Record<string, unknown>
  const isText = (each: unknown): each is string => typeof each === 'string'
  if (isText(at)) {
    if (isText(formula)) return { at, formula: formula.replace(/^=/u, '') }
    if (isText(from) && isText(to)) return { at, from, to }
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value))
      return { at, value: value as string | number | boolean | null }
  }
  throw new Usage(`${JSON.stringify(given)}: ${SHAPES}`)
}

function edit([base, made, changes]: readonly string[]): number {
  if (base === undefined || made === undefined || changes === undefined)
    throw new Usage('edit takes the file, the new file and the file with the changes')
  if (resolve(base) === resolve(made))
    throw new Usage('the new file is another one than the file: that one stays as it is')
  const listed: unknown = JSON.parse(readFileSync(changes, 'utf8'))
  if (!Array.isArray(listed) || listed.length === 0) throw new Usage(SHAPES)
  const edited = editOffice(readFileSync(base), listed.map(editOf), LIMITS)
  if (typeof edited === 'string') {
    console.log(`Nothing was written: ${UNREAD[edited]}.`)
    return 1
  }
  if ('refused' in edited) {
    console.log('Nothing was written. Not one change is made when one cannot be:')
    for (const { at, why } of edited.refused) console.log(`- ${at}: ${WHY[why]}`)
    return 1
  }
  writeFileSync(made, edited.bytes)
  console.log(`Changed ${String(listed.length)} and nothing else: ${made}`)
  return 0
}

function check([file, ...required]: readonly string[]): number {
  if (file === undefined) throw new Usage('check takes the file')
  const checked = checkOffice({ bytes: readFileSync(file), required }, LIMITS)
  console.log(checkedText(checked))
  return checked.checks.some(
    each => each.weight === 'trouble' && 'found' in each && each.found.length > 0,
  )
    ? 1
    : 0
}

const COMMANDS: Readonly<Record<string, (given: readonly string[]) => number>> = { edit, check }

try {
  const [name = '', ...given] = process.argv.slice(2)
  const run = COMMANDS[name]
  if (run === undefined)
    throw new Usage(
      'office.mjs edit <file> <new file> <changes.json>, or office.mjs check <file> [what has to stand in it …]',
    )
  process.exitCode = run(given)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 2
}
