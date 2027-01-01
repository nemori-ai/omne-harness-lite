import { compareWorkbooks } from './compare-excel.ts'
import { compareSlides, compareTexts } from './compare-text.ts'
import type { Comparison, Notice } from './difference.ts'
import { faultsOf } from './faults.ts'
import { BadPart, openPackage, type OfficePackage } from './package.ts'
import { slideFacts } from './slide-units.ts'
import { wordFacts } from './word-units.ts'
import { BadXml, readXml } from './xml.ts'
import type { PackageLimits } from './zip.ts'

export type CompareInput = Readonly<{
  now: Uint8Array
  /** What it was made from, where that is known. */
  base?: Uint8Array
  isNew: boolean
  /** The places that were to change, as reading writes them. */
  meant: readonly string[]
  /** The moment of the question, in milliseconds. */
  at: number
}>
export type Compared =
  | (Readonly<{ kind: 'within' | 'beyond' }> & Comparison)
  /** Nothing that anybody reads is another. */
  | Readonly<{ kind: 'same'; isToTheByte: boolean }>
  | Readonly<{ kind: 'broken'; faults: readonly string[] }>
  | Readonly<{ kind: 'needs-base'; created: string; revision: number }>
  | Readonly<{ kind: 'new'; created: string | undefined }>
  | Readonly<{
      kind: 'not-compared'
      why: 'encrypted' | 'too-large' | 'base-unreadable' | 'other-kind'
    }>

const DAY_MS = 86_400_000
/** What the templates of python-docx and python-pptx say of every file made from them. */
const OF_TEMPLATES = new Set(['2013-12-23T23:15:00Z', '2013-01-27T09:14:16Z'])

function madeWhen(
  pack: OfficePackage,
): Readonly<{ created: string | undefined; revision: number }> {
  const path = pack.relationsOf('').find(({ type }) => type === 'core-properties')?.target
  const said = { created: '', revision: '' }
  let inside = ''
  readXml((path === undefined ? undefined : pack.text(path)) ?? '<none/>', {
    open: ({ name }) => void (inside = name),
    text(value) {
      if (inside === 'created' || inside === 'revision') said[inside] += value.trim()
    },
    close: () => void (inside = ''),
  })
  return { created: said.created || undefined, revision: Number(said.revision) || 0 }
}

/** Whether a file nobody said anything of shows that it was made from another. */
function judgedAlone(now: OfficePackage, { isNew, at }: CompareInput): Compared {
  const { created, revision } = madeWhen(now)
  if (isNew || created === undefined || OF_TEMPLATES.has(created)) return { kind: 'new', created }
  const isOld = at - Date.parse(created) > DAY_MS
  return isOld || revision > 1
    ? { kind: 'needs-base', created, revision }
    : { kind: 'new', created }
}

function compared(base: OfficePackage, now: OfficePackage, meant: readonly string[]): Comparison {
  if (now.kind === 'excel') return compareWorkbooks(base, now, meant)
  return now.kind === 'word'
    ? compareTexts(wordFacts(base), wordFacts(now), meant)
    : compareSlides(slideFacts(base), slideFacts(now), meant)
}

function against(base: OfficePackage, now: OfficePackage, input: CompareInput): Compared {
  const held = faultsOf(base)
  const faults = faultsOf(now).filter(fault => !held.includes(fault))
  if (faults.length > 0) return { kind: 'broken', faults }
  const { notices, ...found } = compared(base, now, input.meant)
  const { changed, followed, beyond } = found
  if (changed.length + followed.length + beyond.length + notices.length === 0)
    return { kind: 'same', isToTheByte: false }
  const more: Notice[] = [
    ...(base.isSigned ? [{ what: 'signature-lost' as const, at: [] }] : []),
    ...(held.length > 0 ? [{ what: 'broken-before' as const, at: held }] : []),
  ]
  return { kind: beyond.length > 0 ? 'beyond' : 'within', ...found, notices: [...notices, ...more] }
}

/** What became of a file, against the one it was made from: whether only what was meant to change did. */
export function compareOffice(input: CompareInput, limits: PackageLimits): Compared {
  try {
    const now = openPackage(input.now, limits)
    if (now === 'damaged') return { kind: 'broken', faults: ['the file: it is no whole package'] }
    if (typeof now === 'string') return { kind: 'not-compared', why: now }
    if (input.base === undefined) {
      const faults = faultsOf(now)
      return faults.length > 0 ? { kind: 'broken', faults } : judgedAlone(now, input)
    }
    if (Buffer.compare(input.base, input.now) === 0) return { kind: 'same', isToTheByte: true }
    const base = openPackage(input.base, limits)
    if (typeof base === 'string') return { kind: 'not-compared', why: 'base-unreadable' }
    if (base.kind !== now.kind) return { kind: 'not-compared', why: 'other-kind' }
    return against(base, now, input)
  } catch (error) {
    if (error instanceof BadXml || error instanceof BadPart)
      return { kind: 'broken', faults: [`the file: ${error.message}`] }
    throw error
  }
}
