import type { Violation } from '@omne-harness/repo-toolchain/core/rule'
import {
  HYGIENE_BASELINE_PATH,
  LIMIT_KEYS,
  type Band,
  type HygieneBaseline,
  type HygieneLimits,
} from './baseline.ts'
import { DOCUMENT_MESSAGE, isAllowedDocument } from './documents.ts'
import type { BandMeasure, Measurements } from './measure.ts'

export const DOCUMENT_RULE = 'hygiene-document-allowlist'
export const COMMENT_RULE = 'hygiene-comment-forms'
export const SIZE_RULE = 'hygiene-size-bands'
export const RATCHET_RULE = 'hygiene-baseline-ratchet'

const LOOSE = '基线过宽，收紧到当前值'

export function documentViolations(current: Measurements, baseline: HygieneBaseline): Violation[] {
  const allowed = new Set(baseline.documents)
  return current.documents
    .filter(path => !allowed.has(path))
    .map(path => ({ rule: DOCUMENT_RULE, path, line: 1, message: DOCUMENT_MESSAGE }))
}

export function commentViolations(current: Measurements, baseline: HygieneBaseline): Violation[] {
  const out: Violation[] = []
  for (const [path, found] of current.comments) {
    const recorded = baseline.comments[path] ?? 0
    if (found.count > recorded)
      out.push({
        rule: COMMENT_RULE,
        path,
        line: found.firstLine,
        message:
          `注释违例 ${found.count} 条（禁止的形式 ${found.forms}、` +
          `${baseline.limits.commentRunLines} 行以上的注释块 ${found.runs}、` +
          `注释行数超线 ${found.dense}），基线 ${recorded} 条`,
      })
  }
  return out
}

type Totals = Readonly<Record<string, number>>
type Bands = Readonly<Record<string, Band>>
type Words = Readonly<{ limit: keyof HygieneLimits; unit: string; what: string }>

/** What is measured as a whole, and what is counted where one of its kind is over the line. */
const FILES: Words = { limit: 'fileLines', unit: '行', what: '文件' }
const SPECS: Words = { limit: 'specChars', unit: '字', what: '规格' }
const FUNCTIONS: Words = { limit: 'functionLines', unit: '行', what: '函数' }
const LONG_LINES: Words = { limit: 'specLineChars', unit: '字', what: '行' }

const isOver = (found: Band, recorded: Band): boolean =>
  found.count > recorded.count || found.longest > recorded.longest

export function sizeViolations(current: Measurements, baseline: HygieneBaseline): Violation[] {
  const out: Violation[] = []
  const totals = (found: ReadonlyMap<string, number>, kept: Totals, words: Words) => {
    const { limit, unit, what } = words
    for (const [path, total] of found) {
      const recorded = kept[path]
      if (recorded !== undefined && total <= recorded) continue
      const line = `超过 ${baseline.limits[limit]} ${unit}的上限`
      const message = `${what} ${total} ${unit}，${line}，基线 ${recorded ?? '无条目'}`
      out.push({ rule: SIZE_RULE, path, line: 1, message })
    }
  }
  const bands = (found: ReadonlyMap<string, BandMeasure>, kept: Bands, words: Words) => {
    const { limit, unit, what } = words
    const say = ({ count, longest }: Band) => `${count} 个、最长 ${longest} ${unit}`
    for (const [path, band] of found) {
      const recorded = kept[path]
      if (recorded !== undefined && !isOver(band, recorded)) continue
      const known = recorded === undefined ? '基线无条目' : `基线 ${say(recorded)}`
      const message = `超过 ${baseline.limits[limit]} ${unit}的${what} ${say(band)}；${known}`
      out.push({ rule: SIZE_RULE, path, line: band.longestLine, message })
    }
  }
  totals(current.files, baseline.sizes.files, FILES)
  bands(current.functions, baseline.sizes.functions, FUNCTIONS)
  totals(current.specChars, baseline.specs.chars, SPECS)
  bands(current.specLongLines, baseline.specs.longLines, LONG_LINES)
  return out
}

export function looseBaselineViolations(
  current: Measurements,
  baseline: HygieneBaseline,
  isPrivateMember: (directory: string) => boolean,
): Violation[] {
  const out: Violation[] = []
  const loose = (path: string, detail: string) =>
    out.push({ rule: RATCHET_RULE, path, line: 1, message: `${LOOSE}（${detail}）` })
  for (const path of baseline.documents) {
    if (!current.documentPaths.has(path)) loose(path, '文档已不存在')
    else if (isAllowedDocument(path, isPrivateMember)) loose(path, '文档已在白名单里')
  }
  for (const [path, recorded] of Object.entries(baseline.comments)) {
    if (!current.sourcePaths.has(path)) loose(path, '文件已不存在')
    else {
      const found = current.comments.get(path)?.count ?? 0
      if (found < recorded) loose(path, `注释违例 ${recorded} 条，现 ${found} 条`)
    }
  }
  const totals = (
    kept: Totals,
    { limit, unit }: Words,
    found: ReadonlyMap<string, number>,
    paths: ReadonlySet<string>,
  ) => {
    for (const [path, recorded] of Object.entries(kept)) {
      const total = found.get(path)
      if (!paths.has(path)) loose(path, '文件已不存在')
      else if (total === undefined) loose(path, `已不超 ${baseline.limits[limit]} ${unit}`)
      else if (total < recorded) loose(path, `${unit}数 ${recorded}，现 ${total}`)
    }
  }
  const bands = (
    kept: Bands,
    { limit, unit, what }: Words,
    found: ReadonlyMap<string, Band>,
    paths: ReadonlySet<string>,
  ) => {
    const say = ({ count, longest }: Band) => `${count} 个、最长 ${longest}`
    for (const [path, recorded] of Object.entries(kept)) {
      const band = found.get(path)
      if (!paths.has(path)) loose(path, '文件已不存在')
      else if (band === undefined)
        loose(path, `已无超过 ${baseline.limits[limit]} ${unit}的${what}`)
      else if (isOver(recorded, band)) loose(path, `超线${what} ${say(recorded)}，现 ${say(band)}`)
    }
  }
  totals(baseline.sizes.files, FILES, current.files, current.sourcePaths)
  bands(baseline.sizes.functions, FUNCTIONS, current.functions, current.sourcePaths)
  totals(baseline.specs.chars, SPECS, current.specChars, current.specPaths)
  bands(baseline.specs.longLines, LONG_LINES, current.specLongLines, current.specPaths)
  return out
}

export function growthViolations(current: HygieneBaseline, base: HygieneBaseline): Violation[] {
  const out: Violation[] = []
  const grew = (detail: string) =>
    out.push({
      rule: RATCHET_RULE,
      path: HYGIENE_BASELINE_PATH,
      line: 1,
      message: `基线对基点只许变短：${detail}`,
    })
  for (const key of LIMIT_KEYS)
    if (current.limits[key] > base.limits[key])
      grew(`limits.${key} ${current.limits[key]} 大于基点的 ${base.limits[key]}`)
  const baseDocuments = new Set(base.documents)
  for (const path of current.documents) if (!baseDocuments.has(path)) grew(`documents 新增 ${path}`)
  const totals = (name: string, now: Totals, before: Totals) => {
    for (const [path, value] of Object.entries(now)) {
      const known = before[path]
      if (known === undefined) grew(`${name} 新增 ${path}`)
      else if (value > known) grew(`${name} ${path} 由 ${known} 变为 ${value}`)
    }
  }
  const bands = (name: string, now: Bands, before: Bands) => {
    const say = ({ count, longest }: Band) => `${count} 个、最长 ${longest}`
    for (const [path, value] of Object.entries(now)) {
      const known = before[path]
      if (known === undefined) grew(`${name} 新增 ${path}`)
      else if (isOver(value, known)) grew(`${name} ${path} 由 ${say(known)} 变为 ${say(value)}`)
    }
  }
  totals('comments', current.comments, base.comments)
  totals('sizes.files', current.sizes.files, base.sizes.files)
  bands('sizes.functions', current.sizes.functions, base.sizes.functions)
  totals('specs.chars', current.specs.chars, base.specs.chars)
  bands('specs.longLines', current.specs.longLines, base.specs.longLines)
  return out
}
