import type { InstructionSection } from './definition.ts'

/** Each line of a text with the first-level heading it stands under. A heading inside a fence is text. */
function underHeadings(text: string): readonly Readonly<{ line: string; heading?: string }>[] {
  let under: string | undefined
  let fence: string | undefined
  return text.split('\n').map(line => {
    const mark = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1]
    if (fence !== undefined) {
      if (mark?.startsWith(fence) === true) fence = undefined
    } else {
      fence = mark
      under = /^# +(.+?)[ #]*$/u.exec(line)?.[1] ?? under
    }
    return under === undefined ? { line } : { line, heading: under }
  })
}

/** What is wrong with the parts a text says a call leaves out, in words. */
export function notInCallsProblem(text: string | undefined, parts: unknown): string | undefined {
  if (parts === undefined) return undefined
  if (!Array.isArray(parts) || parts.length === 0 || parts.some(part => typeof part !== 'string'))
    return 'notInCalls is not a list of first-level headings of the instructions'
  if (new Set(parts).size !== parts.length) return 'notInCalls names a heading twice'
  const headings = new Set(underHeadings(text ?? '').map(({ heading }) => heading))
  const missing = (parts as readonly string[]).find(part => !headings.has(part))
  return missing === undefined
    ? undefined
    : `notInCalls names ${JSON.stringify(missing)}, and the instructions have no first-level heading of that text`
}

/** The instructions as a call takes them: without the parts their definition says a call leaves out. A definition that says none is taken whole. */
export function instructionsInCalls(
  sections: readonly InstructionSection[],
): readonly InstructionSection[] {
  return sections
    .map(section => {
      const out = section.notInCalls ?? []
      if (out.length === 0) return section
      const left = underHeadings(section.text).filter(
        ({ heading }) => heading === undefined || !out.includes(heading),
      )
      const text = left.map(({ line }) => line).join('\n')
      return { id: section.id, text: text.trimEnd() }
    })
    .filter(({ text }) => text !== '')
}
