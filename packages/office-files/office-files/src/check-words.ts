import type { Finding } from './check.ts'

export type Said = Readonly<{ at: string; text: string }>

/** What a draft or a template leaves for somebody to fill in. */
const LEFT_TO_FILL =
  /(?<![A-Za-z0-9])(?:TODO|FIXME|X{3,})(?![A-Za-z0-9])|×{2,}|待填写?(?=$|[^\p{Script=Han}])|(?:请在?)?此处(?:填写|添加|插入|输入)[^\s，。]{0,8}|(?:单击|点击)(?:此处|以)[^\s，。]{0,12}|\bclick (?:here )?to (?:add|edit|enter)\b[\w ]{0,20}|\blorem ipsum\b|\{\{[^{}]{1,60}\}\}|\[(?:your|insert|company name|client name|date)\b[^\]]{0,40}\]/giu

/** Words for what nobody knows yet: an honest answer, or one that was forgotten. */
const OPEN = /(?<![A-Za-z0-9])(?:TBD|TBC)(?![A-Za-z0-9])|待(?:定|补充?)(?=$|[^\p{Script=Han}])/giu

const foundIn = (said: readonly Said[], words: RegExp, tells: string): readonly Finding[] =>
  said.flatMap(({ at, text }) =>
    [...new Set([...text.matchAll(words)].map(([found]) => found.trim()))].map(found => ({
      at,
      says: `${JSON.stringify(found)} ${tells}`,
    })),
  )
export const placeholdersIn = (said: readonly Said[]): readonly Finding[] =>
  foundIn(said, LEFT_TO_FILL, 'is still there')
export const openIn = (said: readonly Said[]): readonly Finding[] =>
  foundIn(said, OPEN, 'stands there: right if nobody knows yet, wrong if it was forgotten')

const flat = (text: string) => text.normalize('NFKC').replace(/\s+/gu, '').toLowerCase()
/** What was named and stands in no one place of the file. */
export function missingFrom(
  said: readonly Said[],
  required: readonly string[],
): readonly Finding[] {
  const all = said.map(({ text }) => flat(text))
  return required
    .filter(each => !all.some(text => text.includes(flat(each))))
    .map(each => ({ at: '', says: `${JSON.stringify(each)} is nowhere` }))
}

/** A name of something, a number and its unit: `合同总价为 450 万元`, `Total: 450 USD`. */
const NUMBERED =
  /(?<![\d\p{L}]\s?)([\p{Script=Han}]{2,16}|[A-Za-z]{3,}(?: [A-Za-z]{3,}){0,3})\s*(?:[:：=]|为|是|共)\s*([-−]?\d[\d,]*(?:\.\d+)?)\s*(%|[万亿]?(?:美元|欧元|元|人|件|次|天|个月|年|页|套|台|吨|家|份)|[万亿]|[A-Za-z]{1,4}\b)/gu
const LINKS = /(?:为|是|共|约|共计|合计)+$/u

/** One name with several numbers of one unit, in different places. */
export function disagreeing(said: readonly Said[]): readonly Finding[] {
  const met = new Map<string, Map<string, string>>()
  for (const { at, text } of said)
    for (const [, name, number, unit] of text.matchAll(NUMBERED)) {
      const called = name!.replace(LINKS, '')
      if (called.length < 2) continue
      const key = `${called.toLowerCase()} ${unit!}`
      const numbers = met.get(key) ?? new Map<string, string>()
      met.set(key, numbers)
      const value = `${called} ${String(Number(number!.replaceAll(',', '').replace('−', '-')))} ${unit!}`
      if (!numbers.has(value)) numbers.set(value, at)
    }
  return [...met.values()].flatMap(numbers => {
    const [[first, where], ...others] = [...numbers] as [[string, string], ...[string, string][]]
    return others
      .filter(([, at]) => at !== where)
      .map(([value, at]) => ({ at, says: `${value} here, ${first} at ${where}` }))
  })
}
