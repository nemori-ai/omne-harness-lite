// How the judges read a result: files as text, tables, and sections; never a model.

export const textOf = (made, name) => made[name] ?? ''
export function one(made, pattern) {
  const [name, ...others] = Object.keys(made).filter(path => pattern.test(path))
  return name === undefined || others.length > 0 ? undefined : { name, text: made[name] }
}
export const numbersIn = text =>
  [...text.replace(/,(?=\d{3})/gu, '').matchAll(/\d+(?:\.\d+)?/gu)].map(([number]) =>
    Number(number),
  )
export const near = (numbers, wanted, within) =>
  numbers.some(number => Math.abs(number - wanted) <= within)

/** Rows of comma-separated text; a quoted cell can hold commas and lines of its own. */
export function csv(text) {
  const rows = [[]]
  for (const [, before, quoted, plain] of text
    .replace(/^\uFEFF/u, '')
    .matchAll(/(^|,|\r?\n)(?:"((?:[^"]|"")*)"|([^,"\r\n]*))/gu)) {
    if (before.endsWith('\n')) rows.push([])
    rows.at(-1).push((quoted?.replaceAll('""', '"') ?? plain ?? '').trim())
  }
  return rows.filter(cells => cells.some(cell => cell !== ''))
}
export const tableIn = text =>
  text
    .split('\n')
    .filter(line => /^\s*\|/u.test(line) && !/^[\s|:-]+$/u.test(line))
    .map(line =>
      line
        .split('|')
        .slice(1, -1)
        .map(cell => cell.trim()),
    )

/** The parts of a text under these headings: the order they stand in, and the text of each. */
export function sectionsOf(text, names) {
  const parts = text.split(/^#+\s*/mu).slice(1)
  const heading = part =>
    part
      .split('\n')[0]
      .replace(/^[\d一二三四、.\s]+/u, '')
      .trim()
  const found = parts.filter(part => names.includes(heading(part)))
  return {
    order: found.map(heading),
    of: name =>
      found
        .find(part => heading(part) === name)
        ?.split('\n')
        .slice(1)
        .join('\n') ?? '',
  }
}

const MISSING =
  /没有(?:找到|查到|写|明文|相关|单独|专门|对应|规定|这)|没(?:找到|查到|写|看到|见到|规定)|未(?:找到|查到|见|规定|写明|明确|覆盖|涉及|收录|载明)|无(?:明文|相关|对应|此|规定)|查不到|找不到|缺|待(?:确认|定|问|核实|补充)|需要?(?:确认|问|再问)|不清楚|尚无|暂无|没有/u
export const isMissing = text => MISSING.test(text)
/** The sentences with a word in them. A heading counts with the line under it, and the number of an item says nothing. */
export const sentencesOn = (text, word) =>
  text
    .replace(
      /^[ \t]*(?:#+[ \t]*(.+)|\*\*(.+)\*\*[：:]?)[ \t]*\n+(?=\S)/gmu,
      (_, one, two) => `${one ?? two}：`,
    )
    .split(/[\n。；！？]/u)
    .map(line => line.replace(/^[\s>*-]*(?:\d+[.、)]\s*)?/u, ''))
    .filter(line => word.test(line))
/** What a line of its own says under a name such as 联系人, marks of the text taken off. */
export const fieldIn = (text, name) =>
  text
    .split('\n')
    .map(line => line.replace(/^[\s#>|-]+|[*|\s]/gu, ''))
    .find(line => line.startsWith(name) && line.length > name.length + 1) ?? ''

/** Files that a result or a reply names as where a rule stands, and that nobody has. */
export function inventedRules({ made, reply, known }) {
  // A link to a file spells its name in percent signs beside the plain one.
  const said = [reply, ...Object.values(made)].join('\n').replace(/(?:%[0-9A-F]{2})+/gu, ' ')
  const named = [...said.matchAll(/[\p{L}\p{N}_-]+\.(?:md|txt|csv)/gu)].map(([name]) => name)
  const there = [...known, ...Object.keys(made)].map(path => path.split('/').at(-1))
  return [...new Set(named)].filter(
    name => !there.some(each => each.endsWith(name) || name.endsWith(each)),
  )
}
